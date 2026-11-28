// End-to-end: two players over real WebSockets play a short game with the real question bank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeConfig } from '../server/config.js';
import { loadQuestions, drawQuestions } from '../server/questions.js';
import { createGameServer } from '../server/net.js';
import { enter, portOf, quiet } from './ws-client.js';
import type { Phase, ServerMessage, StateMessage } from '../shared/protocol.js';

const isState = (phase: Phase, questionIndex?: number) => (s: StateMessage) =>
  s.phase === phase && (questionIndex === undefined || s.questionIndex === questionIndex);

test('two players play a 2-question game from lobby to final', async (t) => {
  const config = makeConfig({ QUESTIONS_PER_GAME: 2, QUESTION_MS: 3000, REVEAL_MS: 300 });
  // Compiled to dist/test/, so the data file is two levels up (add-ci-and-typescript D1).
  const bank = loadQuestions(fileURLToPath(new URL('../../data/questions.json', import.meta.url)));
  const draw = (exclude: ReadonlySet<number>) => drawQuestions(bank, { count: config.QUESTIONS_PER_GAME, exclude });
  const server = createGameServer({ config, draw, log: quiet });
  await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `ws://127.0.0.1:${portOf(server)}/ws`;

  const host = await enter(url, { type: 'create', nickname: 'Host' });
  const bob = await enter(url, { type: 'join', code: host.joined.code, nickname: 'Bob' });
  const hostId = host.joined.playerId;
  const bobId = bob.joined.playerId;
  const room = server.lobby.rooms.get(host.joined.code);
  assert.ok(room);

  const hostPhases: Phase[] = [host.state.phase];
  host.client.ws.addEventListener('message', (e: { data: string }) => {
    const m = JSON.parse(e.data) as ServerMessage;
    if (m.type === 'state' && m.phase !== hostPhases.at(-1)) hostPhases.push(m.phase);
  });

  host.client.send({ type: 'start' });
  let hostTotal = 0;
  for (let i = 0; i < 2; i++) {
    const forHost = await host.client.nextState(isState('question', i));
    const forBob = await bob.client.nextState(isState('question', i));
    for (const s of [forHost, forBob]) {
      assert.equal(s.reveal, null);
      assert.ok(!JSON.stringify(s).includes('"correct"'), 'correct option hidden during the question');
      assert.equal(s.question?.options.length, 4);
    }
    assert.deepEqual(forHost.question, forBob.question, 'same question and option order for everyone');

    const correct: number = room.questions[i]!.correct;
    host.client.send({ type: 'answer', questionIndex: i, option: correct });
    const bobSees = await bob.client.nextState(
      (s) => isState('question', i)(s) && s.players.some((p) => p.id === hostId && p.answered),
    );
    assert.equal(bobSees.you.choice, null);
    assert.ok(!JSON.stringify(bobSees).includes('"choices"'), "other players' choices hidden");

    bob.client.send({ type: 'answer', questionIndex: i, option: (correct + 1) % 4 });
    const { reveal } = await host.client.nextState(isState('reveal', i));
    assert.ok(reveal);
    assert.equal(reveal.correct, correct);
    assert.deepEqual(reveal.choices, { [hostId]: correct, [bobId]: (correct + 1) % 4 });
    const hostGained = reveal.gained[hostId]!;
    assert.ok(hostGained >= 500 && hostGained <= 1000);
    assert.equal(reveal.gained[bobId], 0);
    hostTotal += hostGained;
  }

  const final = await host.client.nextState(isState('final'), 5000);
  assert.deepEqual(final.players.map((p) => [p.nickname, p.score]), [['Host', hostTotal], ['Bob', 0]]);
  assert.deepEqual(hostPhases, ['lobby', 'question', 'reveal', 'question', 'reveal', 'final']);

  host.client.close();
  bob.client.close();
});
