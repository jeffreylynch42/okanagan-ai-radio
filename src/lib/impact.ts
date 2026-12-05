const IMPACT_RE =
  /\b(road(?:s|way)?|highway|hwy|closure|closed|detour|delay|slippery|black ice?|drivebc|travel advisory|blizzard|snowfall|snow(fall)? warning|wind warning|weather (?:warning|watch|advisory)|flood|wildfire|evacuation|outage|power outage|boil[- ]water|water main|utility|utilities|bc hydro|icbc|insurance (?:rate|premium)|rate (?:cut|hike|decision|hold|announcement)|policy rate|overnight rate|basis points?|mortgage|interest rate|tax(?:es|ation)?|property tax|school tax|gst|pst|carbon tax|cpp|employment insurance|\bei\b|benefit(?:s)? change|child benefit|cost of living|hydro rate|gas price|fuel price|minimum wage|housing|rental|rent(?:s|al|als|ers)?|zoning|bylaw|business licen[cs]e|utility bill|budget|council budget|municipal budget|property (?:tax|taxes)|school(?:s| district)?|sd\s*23|bus cancell|class cancell|hospital|emergency room|\ber\b|clinic|healthcare|health care|interior health|vaccine|immunization|outbreak|wait time|new law|takes effect|comes into force|comes into effect|regulation|tuition|ferry (?:cancell|delay)|airport|flight cancell)\b/i;

const SKIP_RE =
  /\b(horoscope|celebrity|hollywood|grammys?|oscars?|red carpet|gossip|scandal|affair|op-?ed|editorial|column:|your letters|you won'?t believe|what we know so far|horse[- ]?race|poll(?:s|ing)? (?:show|say|have|puts)|leadership race|leadership poll|debate recap|campaign trail|wine column|etiquette of|gooey|cookie recipe|clickbait|box office)\b/i;

const CRIME_GOSSIP_RE =
  /\b(stolen|theft|break-?in|missing (?:man|woman|youth|teen|person)|found safe|homicide|stabbing|assault|charged with|court (?:hears|told)|sentenced)\b/i;

const PUBLIC_SAFETY_RE =
  /\b(amber alert|evacuation|state of emergency|shelter in place|do not drink|boil[- ]water|public safety|road closure|highway closed|wildfire warning|tsunami)\b/i;

export type ImpactKind =
  | "roads"
  | "weather"
  | "money"
  | "housing"
  | "health"
  | "schools"
  | "services"
  | "jobs"
  | "community"
  | "other";

export function isSkippedStory(title: string, summary = "") {
  const hay = `${title} ${summary}`;
  if (SKIP_RE.test(hay)) return true;
  if (CRIME_GOSSIP_RE.test(hay) && !PUBLIC_SAFETY_RE.test(hay) && !IMPACT_RE.test(hay)) return true;
  return false;
}

export function isImpactStory(title: string, summary = "", options?: { official?: boolean }) {
  const hay = `${title} ${summary}`;
  if (isSkippedStory(title, summary)) return false;
  if (options?.official) return true;
  return IMPACT_RE.test(hay);
}

export function impactKind(title: string, summary = ""): ImpactKind {
  const hay = `${title} ${summary}`;
  if (/\b(road|highway|hwy|closure|detour|slippery|drivebc|travel)\b/i.test(hay)) return "roads";
  if (/\b(weather|warning|watch|advisory|snowfall|blizzard|flood|wind warning)\b/i.test(hay)) return "weather";
  if (/\b(rate|tax|cpp|ei|benefit|hydro|icbc|mortgage|gas price|cost of living|minimum wage)\b/i.test(hay)) {
    return "money";
  }
  if (/\b(housing|rent|rental|mortgage|zoning)\b/i.test(hay)) return "housing";
  if (/\b(health|hospital|clinic|vaccine|outbreak|interior health|er\b)\b/i.test(hay)) return "health";
  if (/\b(school|sd\s*23|tuition|bus cancell|class cancell)\b/i.test(hay)) return "schools";
  if (/\b(bylaw|business licen[cs]e|utility|outage|boil[- ]water|council budget)\b/i.test(hay)) return "services";
  if (/\b(minimum wage|job|employment|layoff)\b/i.test(hay)) return "jobs";
  if (/\b(market|parade|registration|festival|recreation)\b/i.test(hay)) return "community";
  return "other";
}

export function impactLine(kind: ImpactKind) {
  switch (kind) {
    case "roads":
      return "That matters if you're on the road.";
    case "weather":
      return "Worth factoring in before you head out.";
    case "money":
      return "That can show up in household bills and budgets.";
    case "housing":
      return "That can affect housing costs and the rules around renting.";
    case "health":
      return "That can affect how people get care around here.";
    case "schools":
      return "That matters for students and families.";
    case "services":
      return "That's a local service change that can affect day-to-day life.";
    case "jobs":
      return "That can affect work and pay.";
    case "community":
      return "That's one that can change your plans around town.";
    default:
      return "That's one that can affect daily life here.";
  }
}
