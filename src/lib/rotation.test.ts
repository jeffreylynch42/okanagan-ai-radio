import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseTrackIndex, emptyBag, familySpacing, songFamily, takeFromBag } from "./rotation";
import { tracksTooSimilar, type TrackVariety } from "./variety";

describe("songFamily", () => {
  it("strips common version suffixes and ignores case", () => {
    assert.equal(songFamily("Lake Okanagan Summer"), "lake okanagan summer");
    assert.equal(songFamily("Lake Okanagan Summer v2"), "lake okanagan summer");
    assert.equal(songFamily("Lake Okanagan Summer V.2"), "lake okanagan summer");
    assert.equal(songFamily("Ogopogo, There You Go (2)"), "ogopogo there you go");
    assert.equal(songFamily("Vineyard Road (Version 2)"), "vineyard road");
    assert.equal(songFamily("Big White Morning - Remix"), "big white morning");
    assert.equal(songFamily("Big White Morning [Alt]"), "big white morning");
  });
});

describe("rotation spacing", () => {
  const library = [
    { title: "Lake Okanagan Summer" },
    { title: "Ogopogo, There You Go" },
    { title: "Vineyard Road" },
    { title: "Big White Morning" },
    { title: "Lake Okanagan Summer v2" },
    { title: "Ogopogo, There You Go v2" },
    { title: "Vineyard Road (2)" },
    { title: "Big White Morning version 2" },
  ];

  it("uses about half the library, but leaves a family available", () => {
    assert.equal(familySpacing(8, 4), 3);
    assert.equal(familySpacing(8, 8), 4);
    assert.equal(familySpacing(1, 1), 0);
  });

  it("never plays the same family back to back when another family exists", () => {
    const played: string[] = [];
    let cursor = 0;
    const recent: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      const index = chooseTrackIndex(library, cursor, recent);
      const family = songFamily(library[index]!.title);
      if (played.length) assert.notEqual(family, played.at(-1));
      played.push(family);
      recent.push(family);
      cursor = index + 1;
    }
  });

  it("keeps versions at least the spacing distance apart", () => {
    const recent: string[] = [];
    let cursor = 0;
    const window: string[] = [];
    const spacing = familySpacing(library.length, 4);
    for (let i = 0; i < 24; i += 1) {
      const index = chooseTrackIndex(library, cursor, recent);
      const family = songFamily(library[index]!.title);
      assert.equal(window.includes(family), false);
      window.push(family);
      if (window.length > spacing) window.shift();
      recent.push(family);
      cursor = index + 1;
    }
  });

  it("skips a v2 that is next in the raw list", () => {
    const adjacent = [
      { title: "Lake Okanagan Summer" },
      { title: "Lake Okanagan Summer v2" },
      { title: "Ogopogo, There You Go" },
      { title: "Ogopogo, There You Go v2" },
    ];
    const first = chooseTrackIndex(adjacent, 0, []);
    assert.equal(songFamily(adjacent[first]!.title), "lake okanagan summer");
    const second = chooseTrackIndex(adjacent, first + 1, [songFamily(adjacent[first]!.title)]);
    assert.equal(songFamily(adjacent[second]!.title), "ogopogo there you go");
  });
});

describe("deterministic shuffle bag", () => {
  const library = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, title: `Song ${id}` }));

  function run(tracks: { id: string; title: string }[], count: number) {
    let bag = emptyBag();
    const recent: string[] = [];
    const order: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const next = takeFromBag(tracks, bag, recent)!;
      bag = next.bag;
      order.push(next.id);
      recent.push(songFamily(tracks.find((t) => t.id === next.id)!.title));
    }
    return order;
  }

  it("is repeatable and never plays the same song twice in a row", () => {
    const first = run(library, 60);
    assert.deepEqual(first, run(library, 60));
    for (let i = 1; i < first.length; i += 1) assert.notEqual(first[i], first[i - 1]);
  });

  it("plays every song once per cycle", () => {
    const order = run(library, 12);
    assert.deepEqual([...order.slice(0, 6)].sort(), ["a", "b", "c", "d", "e", "f"]);
    assert.deepEqual([...order.slice(6)].sort(), ["a", "b", "c", "d", "e", "f"]);
  });

  it("slots a new upload into the rotation", () => {
    let bag = emptyBag();
    const first = takeFromBag(library, bag, [])!;
    bag = first.bag;
    const more = [...library, { id: "z", title: "Brand New" }];
    const seen = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      const next = takeFromBag(more, bag, [])!;
      bag = next.bag;
      seen.add(next.id);
    }
    assert.ok(seen.has("z"));
  });
});

describe("variety rotation spacing", () => {
  const library: { id: string; title: string; variety: TrackVariety }[] = [
    { id: "a", title: "Mid Male Acoustic One", variety: { vocal: "male", tempoBpm: 108, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "b", title: "Mid Male Acoustic Two", variety: { vocal: "male", tempoBpm: 112, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "c", title: "Female Fiddle Two-Step", variety: { vocal: "female", tempoBpm: 122, tempoBand: "upbeat", leadInstrument: "fiddle" } },
    { id: "d", title: "Duet Rail Trail", variety: { vocal: "duet", tempoBpm: 95, tempoBand: "mid", leadInstrument: "acoustic-guitar" } },
    { id: "e", title: "Female Steel Ballad", variety: { vocal: "female", tempoBpm: 74, tempoBand: "ballad", leadInstrument: "pedal-steel" } },
    { id: "f", title: "Male Tele Two-Step", variety: { vocal: "male", tempoBpm: 120, tempoBand: "upbeat", leadInstrument: "telecaster" } },
  ];

  it("does not play two similar songs back to back when a contrast exists", () => {
    const first = chooseTrackIndex(library, 0, []);
    assert.equal(library[first]!.title, "Mid Male Acoustic One");
    const second = chooseTrackIndex(
      library,
      first + 1,
      [songFamily(library[first]!.title)],
      [library[first]!.variety],
    );
    assert.equal(tracksTooSimilar(library[first]!.variety, library[second]!.variety), false);
    assert.notEqual(library[second]!.id, "b");
  });

  it("keeps takeFromBag from stacking similar songs, and still plays every song once per cycle", () => {
    let bag = emptyBag();
    const recentFamilies: string[] = [];
    const recentVarieties: TrackVariety[] = [];
    const order: string[] = [];
    for (let i = 0; i < 18; i += 1) {
      const next = takeFromBag(library, bag, recentFamilies, recentVarieties)!;
      bag = next.bag;
      const track = library.find((item) => item.id === next.id)!;
      if (recentVarieties.length) {
        const candidates = library.filter((item) => item.id === next.id || next.bag.queue.includes(item.id));
        const hadContrast = candidates.some(
          (item) => item.id !== next.id && !tracksTooSimilar(recentVarieties.at(-1), item.variety),
        );
        if (hadContrast) {
          assert.equal(tracksTooSimilar(recentVarieties.at(-1), track.variety), false);
        }
      }
      order.push(next.id);
      recentFamilies.push(songFamily(track.title));
      recentVarieties.push(track.variety);
    }
    assert.deepEqual([...order.slice(0, 6)].sort(), ["a", "b", "c", "d", "e", "f"]);
    assert.deepEqual([...order.slice(6, 12)].sort(), ["a", "b", "c", "d", "e", "f"]);
  });

  it("does not repeat a song within about half the library", () => {
    const spacing = familySpacing(library.length, library.length);
    let bag = emptyBag();
    const recentFamilies: string[] = [];
    const window: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const next = takeFromBag(library, bag, recentFamilies)!;
      bag = next.bag;
      const family = songFamily(library.find((item) => item.id === next.id)!.title);
      assert.equal(window.includes(family), false);
      window.push(family);
      if (window.length > spacing) window.shift();
      recentFamilies.push(family);
    }
  });
});
