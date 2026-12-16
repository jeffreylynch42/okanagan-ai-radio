import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  copiesInCycle,
  emptyBag,
  songFamily,
  takeFromBag,
  voteWeight,
  weightedCycleEntries,
  type TrackBag,
} from "./rotation";
import type { TrackVariety } from "./variety";

describe("vote weights", () => {
  it("keeps songs with no votes or an even split at normal weight", () => {
    assert.equal(voteWeight(0), 1);
    assert.equal(voteWeight(undefined), 1);
    assert.equal(voteWeight(null), 1);
    assert.equal(voteWeight(Number.NaN), 1);
  });

  it("nudges about 15% per net vote", () => {
    assert.ok(Math.abs(voteWeight(1) - 1.15) < 1e-9);
    assert.ok(Math.abs(voteWeight(2) - 1.3) < 1e-9);
    assert.ok(Math.abs(voteWeight(-1) - 0.85) < 1e-9);
    assert.ok(Math.abs(voteWeight(-2) - 0.7) < 1e-9);
  });

  it("caps at 2x more and 0.5x less", () => {
    assert.equal(voteWeight(7), 2);
    assert.equal(voteWeight(100), 2);
    assert.equal(voteWeight(-4), 0.5);
    assert.equal(voteWeight(-50), 0.5);
  });
});

describe("copies per cycle", () => {
  const ids = Array.from({ length: 40 }, (_, i) => "song-" + i);

  it("plays unvoted songs exactly once every cycle", () => {
    for (const id of ids) for (let c = 1; c <= 60; c += 1) assert.equal(copiesInCycle(id, 1, c), 1);
  });

  it("never leaves a song out two cycles running, and never drops below zero copies", () => {
    for (const net of [-1, -2, -3, -4, -10]) {
      for (const id of ids) {
        let prev = 1;
        for (let c = 1; c <= 200; c += 1) {
          const n = copiesInCycle(id, voteWeight(net), c);
          assert.ok(n === 0 || n === 1);
          if (n === 0) assert.equal(prev, 1, id + " skipped twice at cycle " + c);
          prev = n;
        }
      }
    }
  });

  it("averages close to the weight over many cycles", () => {
    for (const net of [-3, -2, -1, 1, 2, 3, 7]) {
      const w = voteWeight(net);
      let total = 0;
      const cycles = 400;
      for (const id of ids) for (let c = 1; c <= cycles; c += 1) total += copiesInCycle(id, w, c);
      const avg = total / (ids.length * cycles);
      assert.ok(Math.abs(avg - w) < 0.03, "net " + net + " averaged " + avg + " vs weight " + w);
    }
  });

  it("spreads skips and extras across cycles instead of bunching them", () => {
    const skipCycles = new Set<number>();
    for (const id of ids) for (let c = 1; c <= 40; c += 1) if (copiesInCycle(id, 0.85, c) === 0) skipCycles.add(c);
    assert.ok(skipCycles.size > 5);
  });

  it("never builds an empty cycle", () => {
    const tracks = [{ id: "a" }, { id: "b" }];
    for (let c = 1; c <= 20; c += 1) {
      assert.ok(weightedCycleEntries(tracks, c, { a: -20, b: -20 }).entries.length >= 1);
    }
  });
});

describe("vote-weighted shuffle bag", () => {
  const library: { id: string; title: string; variety: TrackVariety }[] = [
    { id: "a", title: "Mid Male Acoustic One", variety: { vocal: "male", tempoBpm: 108, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "b", title: "Mid Male Acoustic Two", variety: { vocal: "male", tempoBpm: 112, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "c", title: "Female Fiddle Two-Step", variety: { vocal: "female", tempoBpm: 122, tempoBand: "upbeat", leadInstrument: "fiddle" } },
    { id: "d", title: "Duet Rail Trail", variety: { vocal: "duet", tempoBpm: 95, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "e", title: "Female Steel Ballad", variety: { vocal: "female", tempoBpm: 74, tempoBand: "ballad", leadInstrument: "pedal-steel" } },
    { id: "f", title: "Male Tele Two-Step", variety: { vocal: "male", tempoBpm: 120, tempoBand: "upbeat", leadInstrument: "telecaster" } },
    { id: "g", title: "Male Piano Heartfelt", variety: { vocal: "male", tempoBpm: 70, tempoBand: "ballad", leadInstrument: "piano" } },
    { id: "h", title: "Duet Mandolin Story", variety: { vocal: "duet", tempoBpm: 100, tempoBand: "mid", leadInstrument: "mandolin" } },
  ];

  function simulate(nets: Record<string, number> | undefined, plays: number) {
    let bag: TrackBag = emptyBag();
    const counts: Record<string, number> = {};
    const recentFamilies: string[] = [];
    const recentVarieties: TrackVariety[] = [];
    const order: string[] = [];
    for (let i = 0; i < plays; i += 1) {
      const next = takeFromBag(library, bag, recentFamilies, recentVarieties, nets)!;
      bag = next.bag;
      const track = library.find((t) => t.id === next.id)!;
      counts[next.id] = (counts[next.id] ?? 0) + 1;
      order.push(next.id);
      recentFamilies.push(songFamily(track.title));
      recentVarieties.push(track.variety);
    }
    return { counts, order };
  }

  it("matches the plain rotation exactly when nobody has voted", () => {
    let bagA: TrackBag = emptyBag();
    let bagB: TrackBag = emptyBag();
    const recent: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      const a = takeFromBag(library, bagA, recent)!;
      const b = takeFromBag(library, bagB, recent, [], {})!;
      assert.equal(a.id, b.id);
      bagA = a.bag;
      bagB = b.bag;
      recent.push(songFamily(library.find((t) => t.id === a.id)!.title));
    }
  });

  it("plays liked songs more and disliked songs less, gently, and never drops a song", () => {
    const nets = { a: 2, b: 1, c: -1, d: -3 };
    const plays = 8000;
    const { counts } = simulate(nets, plays);
    const base = counts["e"]!;
    for (const id of ["f", "g", "h"]) assert.ok(Math.abs(counts[id]! / base - 1) < 0.05);
    assert.ok(counts["a"]! / base > 1.2 && counts["a"]! / base < 1.4, "a ratio " + counts["a"]! / base);
    assert.ok(counts["b"]! / base > 1.08 && counts["b"]! / base < 1.22, "b ratio " + counts["b"]! / base);
    assert.ok(counts["c"]! / base > 0.78 && counts["c"]! / base < 0.92, "c ratio " + counts["c"]! / base);
    assert.ok(counts["d"]! / base > 0.48 && counts["d"]! / base < 0.62, "d ratio " + counts["d"]! / base);
    for (const t of library) assert.ok((counts[t.id] ?? 0) > 0);
  });

  it("keeps repeats spaced and similar songs apart with weighting on", () => {
    const nets = { a: 7, b: 7, c: -5 };
    const { order } = simulate(nets, 1500);
    const spacing = 4;
    for (let i = 1; i < order.length; i += 1) {
      assert.notEqual(order[i], order[i - 1]);
      const window = order.slice(Math.max(0, i - spacing), i);
      assert.equal(window.includes(order[i]!), false, "repeat too soon at " + i + ": " + order.slice(i - 6, i + 1).join(","));
    }
  });

  it("still slots a brand new song into the current cycle", () => {
    let bag: TrackBag = emptyBag();
    const nets = { a: 2 };
    bag = takeFromBag(library, bag, [], [], nets)!.bag;
    const more = [...library, { id: "z", title: "Brand New Song", variety: {} }];
    const seen = new Set<string>();
    for (let i = 0; i < library.length; i += 1) {
      const next = takeFromBag(more, bag, [], [], nets)!;
      bag = next.bag;
      seen.add(next.id);
    }
    assert.ok(seen.has("z"));
  });

  it("brings back a held song once its votes recover", () => {
    // Find an even cycle where c is held.
    let bag: TrackBag = emptyBag();
    const nets: Record<string, number> = { c: -10 };
    let found = false;
    for (let i = 0; i < 400 && !found; i += 1) {
      bag = takeFromBag(library, bag, [], [], nets)!.bag;
      if (bag.held?.includes("c") && bag.queue.length > 2) {
        found = true;
        const recovered = takeFromBag(library, bag, [], [], { c: 0 })!.bag;
        assert.equal(recovered.held?.includes("c") ?? false, false);
        assert.ok(recovered.queue.includes("c") || recovered.done.includes("c"));
      }
    }
    assert.ok(found, "expected c to be held in some even cycle");
  });
});
