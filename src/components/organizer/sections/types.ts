// Props shared by the sections of the merged organizer tabs. `own` is true on the route the section belongs to:
// the messages carried by the URL (?error=…, ?saved=1…) come from the actions of THAT route, so only its section shows them.
export type Query = Record<string, string | string[] | undefined>;
export type SectionProps = { id: string; query: Query; own: boolean };
