import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseTrackIndex, familySpacing, songFamily } from "./rotation";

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
