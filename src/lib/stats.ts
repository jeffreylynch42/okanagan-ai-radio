// Official labour, housing, wage and price figures from Statistics Canada and CMHC.
// Every number on air comes from a fetched series. Nothing is invented.
import { existsSync, readFileSync } from "fs";
import { mkdir, rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";
import { breakProblems, wordsIn } from "@/lib/desk";
import type { StatFact, Story } from "@/lib/types";

const WDS = "https://www150.statcan.gc.ca/t1/wds/rest";
const DAILY_FEED = "https://www150.statcan.gc.ca/n1/rss/dai-quo/0-eng.atom";
const UA = "OkanaganAIRadio/1.0 (personal friends station)";

export const STATS_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
export const STAT_AIR_TTL_MS = 12 * 60 * 60 * 1000;

export type StatUnit = "persons" | "percent" | "dollars" | "index" | "homes";

export type SeriesDef = {
  id: string;
  productId: number;
  coordinate: string;
  unit: StatUnit;
  // How to turn the stored value into a real-world figure. Persons in the CMA
  // labour table are already in thousands with scalar 0, so they use 1000 here.
  scale: number;
  table: string;
  url: string;
};

export type StatPoint = {
  refPer: string;
  value: number;
  releaseTime: string;
  statusCode: number;
  securityLevelCode: number;
};

export type SeriesData = {
  def: SeriesDef;
  points: StatPoint[];
};

const T = (pid: number) => {
  const s = String(pid).padStart(8, "0");
  const table = `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 8)}-01`;
  return { table, url: `https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=${s}01` };
};

function def(id: string, productId: number, coordinate: string, unit: StatUnit, scale = 1): SeriesDef {
  return { id, productId, coordinate, unit, scale, ...T(productId) };
}

// Current, official tables. Coordinates were checked against series titles.
export const SERIES: SeriesDef[] = [
  def("ca_unemp", 14100287, "1.7.1.1.1.1.0.0.0.0", "percent"),
  def("bc_unemp", 14100287, "11.7.1.1.1.1.0.0.0.0", "percent"),
  def("ca_emp", 14100287, "1.3.1.1.1.1.0.0.0.0", "persons", 1000),
  def("bc_emp", 14100287, "11.3.1.1.1.1.0.0.0.0", "persons", 1000),
  def("kel_unemp", 14100459, "48.5.1.1.0.0.0.0.0.0", "percent"),
  def("kel_emp", 14100459, "48.3.1.1.0.0.0.0.0.0", "persons", 1000),
  def("ca_earn", 14100223, "1.2.2.0.0.0.0.0.0.0", "dollars"),
  def("bc_earn", 14100223, "11.2.2.0.0.0.0.0.0.0", "dollars"),
  def("ca_cpi", 18100004, "2.2.0.0.0.0.0.0.0.0", "index"),
  def("bc_cpi", 18100004, "26.2.0.0.0.0.0.0.0.0", "index"),
  def("ca_rent", 18100004, "2.81.0.0.0.0.0.0.0.0", "index"),
  def("bc_rent", 18100004, "26.81.0.0.0.0.0.0.0.0", "index"),
  def("ca_food", 18100004, "2.3.0.0.0.0.0.0.0.0", "index"),
  def("bc_food", 18100004, "26.3.0.0.0.0.0.0.0.0", "index"),
  def("ca_gas", 18100004, "2.184.0.0.0.0.0.0.0.0", "index"),
  def("bc_gas", 18100004, "26.184.0.0.0.0.0.0.0.0", "index"),
  def("kel_starts", 34100154, "35.1.1.0.0.0.0.0.0.0", "homes"),
  def("kel_starts_sf", 34100154, "35.1.2.0.0.0.0.0.0.0", "homes"),
  def("kel_starts_apt", 34100154, "35.1.5.0.0.0.0.0.0.0", "homes"),
  def("kel_under", 34100154, "35.2.1.0.0.0.0.0.0.0", "homes"),
  def("kel_complete", 34100154, "35.3.1.0.0.0.0.0.0.0", "homes"),
  def("ca_starts", 34100143, "1.1.1.0.0.0.0.0.0.0", "homes"),
  def("ca_starts_sf", 34100143, "1.1.2.0.0.0.0.0.0.0", "homes"),
  def("ca_starts_multi", 34100143, "1.1.6.0.0.0.0.0.0.0", "homes"),
  def("bc_starts", 34100143, "20.1.1.0.0.0.0.0.0.0", "homes"),
  def("bc_const", 14100355, "11.6.1.1.0.0.0.0.0.0", "persons", 1000),
  def("bc_mfg", 14100355, "11.7.1.1.0.0.0.0.0.0", "persons", 1000),
  def("bc_retail", 14100355, "11.21.1.1.0.0.0.0.0.0", "persons", 1000),
  def("bc_health", 14100355, "11.15.1.1.0.0.0.0.0.0", "persons", 1000),
  def("bc_foodsvc", 14100355, "11.17.1.1.0.0.0.0.0.0", "persons", 1000),
];

const USABLE_STATUS = new Set([0, 3, 4, 5, 6]); // normal, or data quality excellent to acceptable

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function monthLabel(refPer: string) {
  const match = /^(\d{4})-(\d{2})/.exec(refPer);
  if (!match) return refPer;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : refPer;
}

export function formatCount(value: number) {
  const rounded = Math.round(value);
  return Math.abs(rounded).toLocaleString("en-US").replace(/\u00a0/g, ",");
}

export function formatPercent(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

// Large year-over-year moves are spoken as whole percents. Smaller inflation
// figures keep one decimal so a 2.5 percent rise is not rounded away.
export function formatChangePct(value: number) {
  const abs = Math.abs(value);
  if (abs >= 10) return String(Math.round(abs));
  return formatPercent(abs);
}

export function formatDollars(value: number) {
  return formatCount(value);
}

export function percentChange(current: number, previous: number) {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

export function scaleValue(value: number, def: Pick<SeriesDef, "scale">) {
  return value * def.scale;
}

function usable(point: StatPoint | undefined): point is StatPoint {
  if (!point || point.value == null || !Number.isFinite(point.value)) return false;
  if (!USABLE_STATUS.has(point.statusCode)) return false;
  if (point.securityLevelCode === 1) return false;
  return true;
}

export function latest(series: SeriesData | undefined) {
  return series?.points.filter(usable).at(-1) ?? null;
}

export function previous(series: SeriesData | undefined, from = latest(series)) {
  if (!series || !from) return null;
  const usablePoints = series.points.filter(usable);
  const index = usablePoints.findIndex((p) => p.refPer === from.refPer);
  return index > 0 ? usablePoints[index - 1]! : null;
}

export function yearAgo(series: SeriesData | undefined, from = latest(series)) {
  if (!series || !from) return null;
  const match = /^(\d{4})-(.*)$/.exec(from.refPer);
  if (!match) return null;
  const want = `${Number(match[1]) - 1}-${match[2]}`;
  return series.points.filter(usable).find((p) => p.refPer === want) ?? null;
}


export function scaledHistory(series: SeriesData) {
  return series.points.filter(usable).map((point) => scaleValue(point.value, series.def));
}

// Large year-over-year moves are kept only when the recent path supports them.
// Exact (or near) powers of ten are treated as unit or scalar errors and dropped.
export function changeIsSane(input: {
  current: number;
  compare: number;
  history?: number[];
  style?: "stock" | "flow";
}) {
  const { current, compare } = input;
  if (!Number.isFinite(current) || !Number.isFinite(compare) || compare === 0) return false;
  const ratio = Math.abs(current / compare);
  for (const factor of [10, 100, 1000, 10_000]) {
    if (Math.abs(ratio - factor) / factor < 0.03) return false;
    const inv = 1 / factor;
    if (Math.abs(ratio - inv) / inv < 0.03) return false;
  }
  const pct = Math.abs((current - compare) / compare) * 100;
  const extreme = (input.style ?? "stock") === "flow" ? pct >= 800 : pct >= 40;
  if (!extreme) return true;
  const history = (input.history ?? []).filter((value) => Number.isFinite(value));
  if (history.length < 3) return false;
  const earlier = history.slice(0, -1);
  const prev = earlier.at(-1);
  if (prev && prev !== 0 && (current / prev > 8 || prev / current > 8)) return false;
  return earlier.slice(-3).some((value) => Math.abs(value - current) / Math.max(Math.abs(current), 1) <= 0.35);
}

function yoyUsable(series: SeriesData, current: StatPoint, compare: StatPoint, style: "stock" | "flow" = "stock") {
  return changeIsSane({
    current: scaleValue(current.value, series.def),
    compare: scaleValue(compare.value, series.def),
    history: scaledHistory(series),
    style,
  });
}

function pointIsSane(series: SeriesData, point: StatPoint, style: "stock" | "flow" = "stock") {
  const prev = previous(series, point);
  if (!prev) return true;
  return changeIsSane({
    current: scaleValue(point.value, series.def),
    compare: scaleValue(prev.value, series.def),
    history: scaledHistory(series),
    style,
  });
}


function storyFor(def: SeriesDef, title: string, summary: string, releasedAt: number): Story {
  const source = def.productId >= 34100000 && def.productId < 34200000 ? "CMHC" : "Statistics Canada";
  return {
    title,
    url: def.url,
    source,
    place: title.includes("Kelowna") ? "Kelowna" : title.includes("B.C.") || title.includes("British Columbia") ? "B.C." : "Canada",
    publishedAt: releasedAt,
    summary,
    scope: title.includes("Kelowna") ? "local" : title.includes("B.C.") ? "provincial" : "national",
  };
}

function releaseMs(point: StatPoint) {
  const stamp = Date.parse(point.releaseTime);
  return Number.isFinite(stamp) ? stamp : 0;
}

function fact(input: {
  id: string;
  kind: StatFact["kind"];
  title: string;
  body: string;
  point: StatPoint;
  def: SeriesDef;
  extraDefs?: SeriesDef[];
}): StatFact | null {
  const releasedAt = releaseMs(input.point);
  const period = monthLabel(input.point.refPer);
  const text = input.body.replace(/\s+/g, " ").trim();
  if (!text || wordsIn(text) > 68 || breakProblems(text).length) return null;
  const defs = [input.def, ...(input.extraDefs ?? [])];
  return {
    id: input.id,
    kind: input.kind,
    title: input.title,
    body: text,
    period,
    source: defs[0]!.productId >= 34100000 && defs[0]!.productId < 34200000 ? "CMHC" : "Statistics Canada",
    sourceUrl: input.def.url,
    releasedAt,
    stories: [storyFor(input.def, input.title, text, releasedAt)],
  };
}

function get(map: Map<string, SeriesData>, id: string) {
  return map.get(id);
}

export function composeStatFacts(seriesList: SeriesData[]): StatFact[] {
  const map = new Map(seriesList.map((item) => [item.def.id, item]));
  const out: StatFact[] = [];
  const add = (item: StatFact | null) => {
    if (item) out.push(item);
  };

  const kelUnemp = get(map, "kel_unemp");
  const kelEmp = get(map, "kel_emp");
  const bcUnemp = get(map, "bc_unemp");
  const caUnemp = get(map, "ca_unemp");
  const caEmp = get(map, "ca_emp");
  const bcEmp = get(map, "bc_emp");
  const kelU = latest(kelUnemp);
  const bcU = latest(bcUnemp);
  const caU = latest(caUnemp);
  if (kelU && kelUnemp && pointIsSane(kelUnemp, kelU)) {
    const prev = previous(kelUnemp, kelU);
    const yoy = yearAgo(kelUnemp, kelU);
    const kel = scaleValue(kelU.value, kelUnemp.def);
    const prevOk = prev && changeIsSane({ current: kel, compare: scaleValue(prev.value, kelUnemp.def), history: scaledHistory(kelUnemp) });
    const yoyOk = yoy && yoyUsable(kelUnemp, kelU, yoy);
    const monthBit = prevOk && prev
      ? `, ${kel <= scaleValue(prev.value, kelUnemp.def) ? "down" : "up"} from ${formatPercent(scaleValue(prev.value, kelUnemp.def))} percent in the Kelowna area in ${monthLabel(prev.refPer)}`
      : "";
    let meaning = "That's a three-month average, seasonally adjusted.";
    const bits: string[] = [];
    if (bcU && bcUnemp) {
      bits.push(`In B.C., the rate was ${formatPercent(scaleValue(bcU.value, bcUnemp.def))} percent in ${monthLabel(bcU.refPer)}`);
    }
    if (yoyOk && yoy) {
      bits.push(`A year earlier, the Kelowna-area rate was ${formatPercent(scaleValue(yoy.value, kelUnemp.def))} percent, in ${monthLabel(yoy.refPer)}`);
    }
    if (bits.length) meaning = `That's a three-month average. ${bits.join(". ")}.`;
    add(fact({
      id: "kel-unemployment",
      kind: prev && Math.abs(kel - scaleValue(prev.value, kelUnemp.def)) >= 0.8 ? "surprise" : "core",
      title: "Kelowna unemployment",
      body: `The jobless rate in the Kelowna area was ${formatPercent(kel)} percent in ${monthLabel(kelU.refPer)}${monthBit}, according to Statistics Canada. ${meaning}`,
      point: kelU,
      def: kelUnemp.def,
      extraDefs: [bcUnemp?.def].filter(Boolean) as SeriesDef[],
    }));
  }

  const kelE = latest(kelEmp);
  if (kelE && kelEmp && pointIsSane(kelEmp, kelE)) {
    const prev = previous(kelEmp, kelE);
    const jobs = scaleValue(kelE.value, kelEmp.def);
    const change = prev ? scaleValue(kelE.value, kelEmp.def) - scaleValue(prev.value, kelEmp.def) : null;
    const changeOk = change != null && prev && changeIsSane({ current: jobs, compare: scaleValue(prev.value, kelEmp.def), history: scaledHistory(kelEmp) });
    const changeBit = changeOk
      ? `, ${change! >= 0 ? "up" : "down"} ${formatCount(change!)} from ${formatCount(scaleValue(prev!.value, kelEmp.def))} in the Kelowna area in ${monthLabel(prev!.refPer)}`
      : "";
    add(fact({
      id: "kel-employment",
      kind: change != null && Math.abs(change) >= 4000 ? "surprise" : "core",
      title: "Kelowna employment",
      body: `Employment in the Kelowna area was ${formatCount(jobs)} in ${monthLabel(kelE.refPer)}${changeBit}, Statistics Canada says. That's a three-month average of people with a job, seasonally adjusted.`,
      point: kelE,
      def: kelEmp.def,
    }));
  }

  if (caU && caUnemp && caEmp && pointIsSane(caUnemp, caU) && (!latest(caEmp) || pointIsSane(caEmp, latest(caEmp)!))) {
    const jobs = latest(caEmp);
    const prevJobs = jobs ? previous(caEmp, jobs) : null;
    const delta = jobs && prevJobs ? scaleValue(jobs.value, caEmp.def) - scaleValue(prevJobs.value, caEmp.def) : null;
    const jobOk = jobs && prevJobs && delta != null && changeIsSane({ current: scaleValue(jobs.value, caEmp.def), compare: scaleValue(prevJobs.value, caEmp.def), history: scaledHistory(caEmp) });
    const jobBit = jobOk
      ? ` Canada ${delta! >= 0 ? "added" : "lost"} ${formatCount(delta!)} jobs in ${monthLabel(jobs!.refPer)}, seasonally adjusted.`
      : "";
    add(fact({
      id: "canada-unemployment",
      kind: "core",
      title: "Canada unemployment",
      body: `Canada's unemployment rate was ${formatPercent(scaleValue(caU.value, caUnemp.def))} percent in ${monthLabel(caU.refPer)}, according to Statistics Canada.${jobBit} That's the official monthly count from the Labour Force Survey.`,
      point: caU,
      def: caUnemp.def,
      extraDefs: [caEmp.def],
    }));
  }

  if (bcU && bcUnemp && bcEmp && pointIsSane(bcUnemp, bcU) && (!latest(bcEmp) || pointIsSane(bcEmp, latest(bcEmp)!))) {
    const jobs = latest(bcEmp);
    const prevJobs = jobs ? previous(bcEmp, jobs) : null;
    const delta = jobs && prevJobs ? scaleValue(jobs.value, bcEmp.def) - scaleValue(prevJobs.value, bcEmp.def) : null;
    const jobOk = jobs && prevJobs && delta != null && changeIsSane({ current: scaleValue(jobs.value, bcEmp.def), compare: scaleValue(prevJobs.value, bcEmp.def), history: scaledHistory(bcEmp) });
    const jobBit = jobOk
      ? ` B.C. ${delta! >= 0 ? "added" : "lost"} ${formatCount(delta!)} jobs in ${monthLabel(jobs!.refPer)}.`
      : "";
    add(fact({
      id: "bc-unemployment",
      kind: "core",
      title: "B.C. unemployment",
      body: `B.C.'s unemployment rate was ${formatPercent(scaleValue(bcU.value, bcUnemp.def))} percent in ${monthLabel(bcU.refPer)}, according to Statistics Canada.${jobBit} That's the monthly, seasonally adjusted figure.`,
      point: bcU,
      def: bcUnemp.def,
      extraDefs: [bcEmp.def],
    }));
  }

  const bcEarn = get(map, "bc_earn");
  const caEarn = get(map, "ca_earn");
  const earn = latest(bcEarn);
  if (earn && bcEarn && pointIsSane(bcEarn, earn)) {
    const yoy = yearAgo(bcEarn, earn);
    const dollars = scaleValue(earn.value, bcEarn.def);
    const yoyOk = yoy && yoyUsable(bcEarn, earn, yoy);
    const yoyBit = yoyOk && yoy
      ? `, ${dollars >= scaleValue(yoy.value, bcEarn.def) ? "up" : "down"} from ${formatDollars(scaleValue(yoy.value, bcEarn.def))} dollars in B.C. in ${monthLabel(yoy.refPer)}`
      : "";
    const ca = latest(caEarn);
    const meaning = ca && caEarn
      ? `The Canadian average in ${monthLabel(ca.refPer)} was ${formatDollars(scaleValue(ca.value, caEarn.def))} dollars, before taxes, including overtime.`
      : `That's the average weekly pay, before taxes, including overtime.`;
    add(fact({
      id: "bc-earnings",
      kind: "core",
      title: "B.C. average weekly earnings",
      body: `Average weekly earnings in B.C. were ${formatDollars(dollars)} dollars in ${monthLabel(earn.refPer)}${yoyBit}, Statistics Canada says. ${meaning}`,
      point: earn,
      def: bcEarn.def,
      extraDefs: [caEarn?.def].filter(Boolean) as SeriesDef[],
    }));
  }

  const kelStarts = get(map, "kel_starts");
  const kelSf = get(map, "kel_starts_sf");
  const kelApt = get(map, "kel_starts_apt");
  const start = latest(kelStarts);
  if (start && kelStarts && pointIsSane(kelStarts, start, "flow")) {
    const sf = latest(kelSf);
    const apt = latest(kelApt);
    const yoy = yearAgo(kelStarts, start);
    const total = Math.round(scaleValue(start.value, kelStarts.def));
    const sfN = sf && sf.refPer === start.refPer && kelSf ? Math.round(scaleValue(sf.value, kelSf.def)) : null;
    const aptN = apt && apt.refPer === start.refPer && kelApt ? Math.round(scaleValue(apt.value, kelApt.def)) : null;
    const multi = sfN != null ? total - sfN : null;
    const typeBit = sfN != null
      ? `, ${formatCount(sfN)} of them single-family${aptN != null ? ` and ${formatCount(aptN)} apartments` : ""}`
      : "";
    const yoyOk = yoy && yoyUsable(kelStarts, start, yoy, "flow");
    const meaning = yoyOk && yoy
      ? `That's ${formatChangePct(percentChange(total, scaleValue(yoy.value, kelStarts.def)) ?? 0)} percent ${total >= scaleValue(yoy.value, kelStarts.def) ? "more" : "fewer"} than the ${formatCount(scaleValue(yoy.value, kelStarts.def))} started in the Kelowna area in ${monthLabel(yoy.refPer)}.`
      : `Those are actual monthly starts for the Kelowna census metropolitan area, not a yearly rate.`;
    add(fact({
      id: "kel-starts",
      kind: yoyOk && yoy && Math.abs(percentChange(total, scaleValue(yoy.value, kelStarts.def)) ?? 0) >= 15 ? "surprise" : "core",
      title: "Kelowna housing starts",
      body: `Kelowna-area builders started ${formatCount(total)} homes in ${monthLabel(start.refPer)}${typeBit}, says CMHC. ${meaning}`,
      point: start,
      def: kelStarts.def,
      extraDefs: [kelSf?.def, kelApt?.def].filter(Boolean) as SeriesDef[],
    }));
    void multi;
  }

  const kelUnder = get(map, "kel_under");
  const kelDone = get(map, "kel_complete");
  const under = latest(kelUnder);
  const done = latest(kelDone);
  if (under && kelUnder && start && start.refPer === under.refPer && pointIsSane(kelUnder, under)) {
    const yoy = yearAgo(kelUnder, under);
    const n = Math.round(scaleValue(under.value, kelUnder.def));
    const finished = done && done.refPer === under.refPer && kelDone ? Math.round(scaleValue(done.value, kelDone.def)) : null;
    const yoyN = yoy ? Math.round(scaleValue(yoy.value, kelUnder.def)) : null;
    const yoyOk = yoy && yoyUsable(kelUnder, under, yoy);
    const meaning = [
      finished != null ? `Builders in the Kelowna area finished ${formatCount(finished)} homes that month, against ${formatCount(Math.round(scaleValue(start.value, kelStarts!.def)))} starts` : null,
      yoyOk && yoyN != null && yoy ? `In ${monthLabel(yoy.refPer)}, ${formatCount(yoyN)} homes were under construction in the Kelowna area` : null,
    ].filter(Boolean).join(". ");
    add(fact({
      id: "kel-pipeline",
      kind: "surprise",
      title: "Kelowna homes under construction",
      body: `${formatCount(n)} homes were under construction in the Kelowna area in ${monthLabel(under.refPer)}, CMHC says. ${meaning}.`,
      point: under,
      def: kelUnder.def,
      extraDefs: [kelDone?.def, kelStarts?.def].filter(Boolean) as SeriesDef[],
    }));
  }

  const caStarts = get(map, "ca_starts");
  const caSf = get(map, "ca_starts_sf");
  const caMulti = get(map, "ca_starts_multi");
  const caS = latest(caStarts);
  if (caS && caStarts && pointIsSane(caStarts, caS, "flow")) {
    const yoy = yearAgo(caStarts, caS);
    const sf = latest(caSf);
    const total = Math.round(scaleValue(caS.value, caStarts.def));
    const sfN = sf && sf.refPer === caS.refPer && caSf ? Math.round(scaleValue(sf.value, caSf.def)) : null;
    const yoyOk = yoy && yoyUsable(caStarts, caS, yoy, "flow");
    const yoyBit = yoyOk && yoy
      ? `, ${total >= scaleValue(yoy.value, caStarts.def) ? "up" : "down"} from ${formatCount(scaleValue(yoy.value, caStarts.def))} in Canada in ${monthLabel(yoy.refPer)}`
      : "";
    add(fact({
      id: "canada-starts",
      kind: "core",
      title: "Canada housing starts",
      body: `Builders started ${formatCount(total)} homes in ${monthLabel(caS.refPer)} in Canadian centres of 10,000 people or more${sfN != null ? `, ${formatCount(sfN)} of them single-family` : ""}${yoyBit}, says CMHC. That's the actual monthly count, not a seasonally adjusted annual rate.`,
      point: caS,
      def: caStarts.def,
      extraDefs: [caSf?.def, caMulti?.def].filter(Boolean) as SeriesDef[],
    }));
  }

  const bcStarts = get(map, "bc_starts");
  const bcS = latest(bcStarts);
  if (bcS && bcStarts && pointIsSane(bcStarts, bcS, "flow")) {
    const yoy = yearAgo(bcStarts, bcS);
    const total = Math.round(scaleValue(bcS.value, bcStarts.def));
    const yoyOk = yoy && yoyUsable(bcStarts, bcS, yoy, "flow");
    const yoyBit = yoyOk && yoy
      ? `, ${total >= scaleValue(yoy.value, bcStarts.def) ? "up" : "down"} from ${formatCount(scaleValue(yoy.value, bcStarts.def))} in B.C. in ${monthLabel(yoy.refPer)}`
      : "";
    add(fact({
      id: "bc-starts",
      kind: yoyOk && yoy && Math.abs(percentChange(total, scaleValue(yoy.value, bcStarts.def)) ?? 0) >= 15 ? "surprise" : "core",
      title: "B.C. housing starts",
      body: `B.C. builders started ${formatCount(total)} homes in ${monthLabel(bcS.refPer)} in centres of 10,000 people or more${yoyBit}, says CMHC. That's the actual monthly count for the province's cities and towns.`,
      point: bcS,
      def: bcStarts.def,
    }));
  }

  const caCpi = get(map, "ca_cpi");
  const bcCpi = get(map, "bc_cpi");
  const caRent = get(map, "ca_rent");
  const bcRent = get(map, "bc_rent");
  const caFood = get(map, "ca_food");
  const bcFood = get(map, "bc_food");
  const caGas = get(map, "ca_gas");
  const bcGas = get(map, "bc_gas");

  const cpi = latest(bcCpi) ?? latest(caCpi);
  const cpiSeries = latest(bcCpi) ? bcCpi : caCpi;
  if (cpi && cpiSeries && pointIsSane(cpiSeries, cpi)) {
    const yoy = yearAgo(cpiSeries, cpi);
    const yoyPct = yoy ? percentChange(cpi.value, yoy.value) : null;
    const other = cpiSeries.def.id === "bc_cpi" ? caCpi : bcCpi;
    const otherPt = latest(other);
    const otherYoy = other && otherPt ? yearAgo(other, otherPt) : null;
    const otherPct = other && otherPt && otherYoy ? percentChange(otherPt.value, otherYoy.value) : null;
    const place = cpiSeries.def.id === "bc_cpi" ? "B.C." : "Canada";
    const rentSeries = place === "B.C." ? bcRent : caRent;
    const rent = latest(rentSeries);
    const rentYoy = rent && rentSeries ? yearAgo(rentSeries, rent) : null;
    const rentPct = rent && rentYoy && rentSeries ? percentChange(rent.value, rentYoy.value) : null;
    if (yoyPct != null && yoy && yoyUsable(cpiSeries, cpi, yoy)) {
      const rentOk = rent && rentYoy && rentSeries && yoyUsable(rentSeries, rent, rentYoy);
      const otherOk = other && otherPt && otherYoy && yoyUsable(other, otherPt, otherYoy);
      const meaning = rentOk && rentPct != null && rent
        ? `Rents in ${place} were up ${formatPercent(rentPct)} percent in ${monthLabel(rent.refPer)} from a year earlier.`
        : otherOk && otherPct != null && otherPt
          ? `In ${place === "B.C." ? "Canada" : "B.C."}, the all-items index was up ${formatPercent(otherPct)} percent in ${monthLabel(otherPt.refPer)} from a year earlier.`
          : `That's the Consumer Price Index, not seasonally adjusted.`;
      add(fact({
        id: "cpi-inflation",
        kind: "core",
        title: `${place} inflation`,
        body: `Consumer prices in ${place} were ${formatPercent(yoyPct)} percent higher in ${monthLabel(cpi.refPer)} than a year earlier, according to Statistics Canada. ${meaning}`,
        point: cpi,
        def: cpiSeries.def,
        extraDefs: [caCpi?.def, caRent?.def, bcRent?.def].filter(Boolean) as SeriesDef[],
      }));
    }
  }

  const gas = latest(caGas);
  if (gas && caGas && pointIsSane(caGas, gas)) {
    const yoy = yearAgo(caGas, gas);
    const yoyPct = yoy ? percentChange(gas.value, yoy.value) : null;
    const bc = latest(bcGas);
    const bcYoy = bc && bcGas ? yearAgo(bcGas, bc) : null;
    const bcPct = bc && bcYoy && bcGas ? percentChange(bc.value, bcYoy.value) : null;
    if (yoyPct != null && yoy && Math.abs(yoyPct) >= 8 && yoyUsable(caGas, gas, yoy)) {
      const bcOk = bc && bcYoy && bcGas && yoyUsable(bcGas, bc, bcYoy);
      const meaning = bcOk && bcPct != null && bc
        ? `In B.C., gasoline prices were ${bcPct >= 0 ? "up" : "down"} ${formatChangePct(bcPct)} percent in ${monthLabel(bc.refPer)} from a year earlier.`
        : `That's the official gasoline index in the Consumer Price Index, not a pump price in dollars.`;
      add(fact({
        id: "gasoline",
        kind: "surprise",
        title: "Gasoline prices",
        body: `Gasoline prices in Canada were ${yoyPct >= 0 ? "up" : "down"} ${formatChangePct(yoyPct)} percent in ${monthLabel(gas.refPer)} from a year earlier, Statistics Canada says. ${meaning}`,
        point: gas,
        def: caGas.def,
        extraDefs: [bcGas?.def].filter(Boolean) as SeriesDef[],
      }));
    }
  }

  const food = latest(bcFood) ?? latest(caFood);
  const foodSeries = latest(bcFood) ? bcFood : caFood;
  if (food && foodSeries && pointIsSane(foodSeries, food)) {
    const yoy = yearAgo(foodSeries, food);
    const yoyPct = yoy ? percentChange(food.value, yoy.value) : null;
    if (yoyPct != null && yoy && yoyUsable(foodSeries, food, yoy)) {
      const place = foodSeries.def.id === "bc_food" ? "B.C." : "Canada";
      add(fact({
        id: "food-prices",
        kind: Math.abs(yoyPct) >= 5 ? "surprise" : "core",
        title: `${place} food prices`,
        body: `Grocery and restaurant prices in ${place} were ${yoyPct >= 0 ? "up" : "down"} ${formatChangePct(yoyPct)} percent in ${monthLabel(food.refPer)} from a year earlier, according to Statistics Canada. That's the food component of the Consumer Price Index.`,
        point: food,
        def: foodSeries.def,
      }));
    }
  }

  const industries: { id: string; label: string }[] = [
    { id: "bc_retail", label: "retail" },
    { id: "bc_const", label: "construction" },
    { id: "bc_health", label: "health care and social assistance" },
    { id: "bc_foodsvc", label: "accommodation and food services" },
    { id: "bc_mfg", label: "manufacturing" },
  ];
  const industryMoves: { label: string; delta: number; jobs: number; point: StatPoint; def: SeriesDef; yoy: number; yoyPer: string }[] = [];
  for (const row of industries) {
    const series = get(map, row.id);
    const point = latest(series);
    if (!series || !point || !pointIsSane(series, point)) continue;
    const yoy = yearAgo(series, point);
    if (!yoy || !yoyUsable(series, point, yoy)) continue;
    const jobs = scaleValue(point.value, series.def);
    const delta = jobs - scaleValue(yoy.value, series.def);
    industryMoves.push({ label: row.label, delta, jobs, point, def: series.def, yoy: scaleValue(yoy.value, series.def), yoyPer: yoy.refPer });
  }
  industryMoves.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const gain = industryMoves.find((row) => row.delta >= 5000);
  const loss = industryMoves.find((row) => row.delta <= -5000);
  const picked = [gain, loss].filter((row, index, all): row is NonNullable<typeof row> => !!row && all.indexOf(row) === index);
  if (!picked.length && industryMoves[0] && Math.abs(industryMoves[0].delta) >= 5000) picked.push(industryMoves[0]);
  for (const top of picked) {
    add(fact({
      id: `bc-jobs-${top.def.id}`,
      kind: "surprise",
      title: `B.C. ${top.label} jobs`,
      body: `B.C. ${top.label} employed ${formatCount(top.jobs)} people in ${monthLabel(top.point.refPer)}, ${top.delta >= 0 ? "up" : "down"} ${formatCount(top.delta)} from ${monthLabel(top.yoyPer)}, according to Statistics Canada. That's the seasonally adjusted monthly count for the province.`,
      point: top.point,
      def: top.def,
    }));
  }
  const top = picked[0];
  const monthMoves = industryMoves
    .map((row) => {
      const series = get(map, row.def.id);
      const prev = previous(series, row.point);
      if (!series || !prev) return null;
      const delta = scaleValue(row.point.value, series.def) - scaleValue(prev.value, series.def);
      if (!changeIsSane({ current: scaleValue(row.point.value, series.def), compare: scaleValue(prev.value, series.def), history: scaledHistory(series) })) return null;
      return { ...row, monthDelta: delta, prev };
    })
    .filter((row): row is NonNullable<typeof row> => !!row)
    .sort((a, b) => Math.abs(b.monthDelta) - Math.abs(a.monthDelta));
  const monthTop = monthMoves[0];
  if (monthTop && Math.abs(monthTop.monthDelta) >= 4000 && monthTop.def.id !== top?.def.id) {
    add(fact({
      id: `bc-jobs-month-${monthTop.def.id}`,
      kind: "core",
      title: `B.C. ${monthTop.label} jobs, monthly`,
      body: `B.C. ${monthTop.label} ${monthTop.monthDelta >= 0 ? "gained" : "lost"} ${formatCount(monthTop.monthDelta)} jobs in ${monthLabel(monthTop.point.refPer)}, according to Statistics Canada, leaving ${formatCount(monthTop.jobs)} people in that work. That's a seasonally adjusted monthly change.`,
      point: monthTop.point,
      def: monthTop.def,
    }));
  }

  const seen = new Set<string>();
  return out.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function rankStatFacts(facts: StatFact[], now = Date.now()) {
  return facts
    .map((fact) => {
      const ageDays = fact.releasedAt ? (now - fact.releasedAt) / 86_400_000 : 99;
      const fresh = ageDays <= 7 ? 8 : ageDays <= 21 ? 4 : 1;
      const surprise = fact.kind === "surprise" ? 3 : 0;
      const local = /kelowna/i.test(fact.title) || /kelowna/i.test(fact.body) ? 3 : 0;
      return { fact, score: fresh + surprise + local };
    })
    .sort((a, b) => b.score - a.score || b.fact.releasedAt - a.fact.releasedAt)
    .map((row) => row.fact);
}

export function statAiredId(fact: StatFact) {
  return `stat:${fact.id}:${fact.period}`;
}

export function statFingerprint(fact: StatFact) {
  return `${fact.id} ${fact.period} ${fact.body}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

type CacheFile = { v: 1; fetchedAt: number; facts: StatFact[]; errors: string[] };

export function statsCachePath() {
  return path.join(path.dirname(libraryRoot()), "stats-cache.json");
}

export function loadStatsCache(file = statsCachePath(), now = Date.now()): CacheFile | null {
  try {
    if (!existsSync(file)) return null;
    const saved = JSON.parse(readFileSync(file, "utf8")) as CacheFile;
    if (saved.v !== 1 || !Array.isArray(saved.facts)) return null;
    if (now - saved.fetchedAt > STATS_CACHE_TTL_MS) return null;
    return saved;
  } catch {
    return null;
  }
}

export async function saveStatsCache(data: CacheFile, file = statsCachePath()) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data), "utf8");
  await rename(tmp, file);
}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.json() as Promise<unknown>;
}

function parsePoints(raw: unknown): StatPoint[] {
  if (!raw || typeof raw !== "object") return [];
  const rec = raw as { vectorDataPoint?: Record<string, unknown>[] };
  const points: StatPoint[] = [];
  for (const row of rec.vectorDataPoint ?? []) {
    const value = typeof row.value === "number" ? row.value : Number(row.value);
    const refPer = String(row.refPer ?? "");
    if (!refPer || !Number.isFinite(value)) continue;
    points.push({
      refPer,
      value,
      releaseTime: String(row.releaseTime ?? ""),
      statusCode: Number(row.statusCode ?? 0),
      securityLevelCode: Number(row.securityLevelCode ?? 0),
    });
  }
  return points.sort((a, b) => a.refPer.localeCompare(b.refPer));
}

export async function fetchSeriesData(defs: SeriesDef[] = SERIES): Promise<{ series: SeriesData[]; errors: string[] }> {
  const errors: string[] = [];
  const byKey = new Map<string, SeriesDef>();
  for (const def of defs) byKey.set(`${def.productId}|${def.coordinate}`, def);
  const series: SeriesData[] = [];
  const chunks: SeriesDef[][] = [];
  for (let i = 0; i < defs.length; i += 10) chunks.push(defs.slice(i, i + 10));
  for (const chunk of chunks) {
    try {
      const payload = await postJson(`${WDS}/getDataFromCubePidCoordAndLatestNPeriods`, chunk.map((def) => ({
        productId: def.productId,
        coordinate: def.coordinate,
        latestN: 16,
      })));
      const rows = Array.isArray(payload) ? payload : [];
      const seen = new Set<string>();
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const rec = row as { status?: string; object?: { productId?: number; coordinate?: string; vectorDataPoint?: unknown } };
        const obj = rec.object;
        if (!obj) continue;
        const key = `${obj.productId}|${obj.coordinate}`;
        const def = byKey.get(key);
        if (!def) continue;
        if (rec.status !== "SUCCESS") {
          errors.push(`${def.id} did not load.`);
          continue;
        }
        const points = parsePoints(obj);
        if (!points.length) {
          errors.push(`${def.id} returned no values.`);
          continue;
        }
        series.push({ def, points });
        seen.add(key);
      }
      for (const def of chunk) {
        if (!seen.has(`${def.productId}|${def.coordinate}`) && !errors.some((e) => e.startsWith(def.id))) {
          errors.push(`${def.id} was missing from the reply.`);
        }
      }
    } catch (error) {
      errors.push(`Statistics Canada request failed: ${error instanceof Error ? error.message : "error"}`);
    }
  }
  return { series, errors };
}

export async function fetchOfficialStats(options?: { cacheFile?: string; now?: number; force?: boolean }): Promise<{ facts: StatFact[]; errors: string[]; fetchedAt: number }> {
  const now = options?.now ?? Date.now();
  const file = options?.cacheFile ?? statsCachePath();
  if (!options?.force) {
    const cached = loadStatsCache(file, now);
    if (cached) return cached;
  }
  const { series, errors } = await fetchSeriesData();
  const facts = composeStatFacts(series);
  const payload: CacheFile = { v: 1, fetchedAt: now, facts, errors };
  try {
    await saveStatsCache(payload, file);
  } catch (error) {
    errors.push(`Could not cache official stats: ${error instanceof Error ? error.message : "error"}`);
  }
  return payload;
}

export { DAILY_FEED };
