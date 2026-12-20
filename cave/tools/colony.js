// A large colony for the stress check, built straight through the modules (the build tools only work in the
// light and cost stalks; this wants a grown settlement at once). Used by tools/check.js in Node and in the
// browser, so both measure the same settlement.
//
// Fires every 7 tiles outward from the middle of the cave, each with a starting base (tent, half-full stockpile
// of stalks, a full one of potatoes), until there are `tents` tents; then a field for every tent, in the best light within its range.

export function buildColony({ world, MAP, keyOf, roomFor, newFire, newField, rebuildOccupancy, buildStartingBase, inWorkRange, fieldLight, FIELD_SIZE }, tents) {
  const spots = [];
  for (let i = 4; i < MAP - 4; i += 7) for (let j = 4; j < MAP - 4; j += 7) spots.push([i, j]);
  spots.sort((a, b) => Math.hypot(a[0] - MAP / 2, a[1] - MAP / 2) - Math.hypot(b[0] - MAP / 2, b[1] - MAP / 2));
  const tentKeys = () => [...world.objects].filter(([, object]) => object.type === 'tent').map(([key]) => key);
  for (const [i, j] of spots) {
    if (tentKeys().length >= tents) break;
    if (!roomFor({ i, j, length: 1, depth: 1 })) continue;
    world.objects.set(keyOf(i, j), newFire());
    rebuildOccupancy();
    buildStartingBase(i, j);
  }
  for (const tentKey of tentKeys()) {
    const ti = Math.floor(tentKey / MAP), tj = tentKey % MAP;
    let best = null, bestLight = 0.35;
    for (let i = ti - 8; i <= ti + 8; i++) for (let j = tj - 8; j <= tj + 8; j++) {
      const target = { i, j, length: FIELD_SIZE, depth: FIELD_SIZE };
      if (!roomFor(target) || !inWorkRange(tentKey, i + 0.5, j + 0.5)) continue;
      const light = fieldLight(i, j);
      if (light > bestLight) { bestLight = light; best = target; }
    }
    // The tent's settlement's: each starting base is a settlement of its own
    if (best) { world.objects.set(keyOf(best.i, best.j), { ...newField(), settlement: world.objects.get(tentKey).settlement }); rebuildOccupancy(); }
  }
  const counts = {};
  for (const object of world.objects.values()) counts[object.type] = (counts[object.type] ?? 0) + 1;
  return counts;
}
