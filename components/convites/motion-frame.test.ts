import test from 'node:test';
import assert from 'node:assert/strict';
import { particulasMotion } from './motion-frame.ts';
test('quadros em instantes diferentes possuem deslocamento real nas laterais', () => {
  for (const altura of [1024, 1280]) {
    const inicial = particulasMotion(0, 768, altura), depois = particulasMotion(2.5, 768, altura);
    assert(inicial.every((p, n) => Math.abs(p.y - depois[n].y) > 50));
    for (const t of [0, .5, 2.5, 5]) for (const p of particulasMotion(t, 768, altura)) {
      assert(p.x < 45 || p.x > 723);
      assert(p.y >= 20 && p.y <= altura - 20);
    }
    assert.notDeepEqual(inicial, particulasMotion(5, 768, altura));
  }
});
