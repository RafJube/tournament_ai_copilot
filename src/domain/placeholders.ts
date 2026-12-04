// Empty teams: when a tournament does not have all its teams yet, the pools and the schedule can be generated for the WANTED number
// of teams (the capacity): the missing ones ("Team 12", "Team 13"...) are created empty, to be replaced by the real teams later.

export function missingTeamCount(capacity: number | null | undefined, realTeams: number): number {
  if (!capacity || !Number.isInteger(capacity)) return 0;
  return Math.max(0, capacity - realTeams);
}

// Names "<prefix> N" continuing the numbering after the real teams, skipping names already taken (the name is unique in a tournament).
export function placeholderNames(count: number, realTeams: number, prefix: string, taken: Iterable<string> = []): string[] {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const names: string[] = [];
  for (let n = realTeams + 1; names.length < count; n++) {
    const name = `${prefix} ${n}`;
    if (!used.has(name.toLowerCase())) names.push(name);
  }
  return names;
}
