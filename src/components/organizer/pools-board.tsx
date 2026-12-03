"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { StatusToast } from "@/components/ui/status-toast";
import { poolColor } from "@/lib/poolColors";
import { containerOf, containersFromTeams, layoutVersion, moveTeam, sameLayout, toLayoutItems, UNASSIGNED, type Containers } from "@/domain/poolsLayout";
import type { LayoutResult } from "@/app/organizer/[id]/pools/actions";

type Team = { id: string; name: string; pool_id: string | null; pool_position: number | null };
type Pool = { id: string; name: string };

export type PoolsBoardLabels = {
  hint: string;
  unassigned: string;
  emptyPool: string;
  handle: string;
  keyboardHelp: string;
  saving: string;
  saved: string;
  invalid: string;
  stale: string;
  generic: string;
  picked: string;
  movedOver: string;
  movedInto: string;
  dropped: string;
  cancelled: string;
  teams: string;
  teamsOne: string;
  savedMany: string;
  moveTo: string;
  matchesExist: string;
  locked: string;
};

type Message = { kind: "ok" | "error"; text: string; done?: boolean } | null;

type Props = {
  version: string; // changes when the layout changes: the board is rebuilt, the message above it is kept
  tournamentId: string;
  pools: Pool[];
  teams: Team[];
  locked: boolean;
  labels: PoolsBoardLabels;
  save: (input: unknown) => Promise<LayoutResult>;
};

// The drop target is what is UNDER THE POINTER (a team, or the empty part of a pool, or the "no pool" strip).
// "closestCorners" alone picked the card nearest to the corners of the dragged team, so dropping on an empty or
// distant zone landed in another pool. The keyboard has no pointer: it falls back to the nearest corners.
const collisionDetection: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  return underPointer.length > 0 ? underPointer : closestCorners(args);
};

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((acc, [key, value]) => acc.replace(`{${key}}`, String(value)), text);

// Presentation only (also used by the drag overlay, which must NOT register a second sortable item).
function TeamCardView({
  name, position, locked, handleLabel, handleProps, dimmed = false, floating = false, controls, panel = "bg-navy text-white",
}: {
  panel?: string; name: string; position: number; locked: boolean; handleLabel: string;
  handleProps?: Record<string, unknown>; dimmed?: boolean; floating?: boolean; controls?: ReactNode;
}) {
  return (
    <div className={`flex overflow-hidden rounded-xl border bg-card shadow-sm ${dimmed ? "opacity-40" : ""} ${floating ? "shadow-lg" : ""}`}>
      {/* position in the pool, like the time panel of a match card */}
      <span className={`flex w-11 shrink-0 items-center justify-center font-display text-2xl font-bold ${panel}`}>{position}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-2.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words font-display text-xl font-semibold leading-tight">{name}</span>
          {/* the handle alone starts a drag: the rest of the card keeps scrolling the page on a phone; no handle when the pools are locked */}
          {!locked ? (
            <button
              type="button"
              aria-label={fill(handleLabel, { team: name })}
              className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md border text-muted-foreground hover:bg-muted"
              {...handleProps}
            >
              <span aria-hidden>⋮⋮</span>
            </button>
          ) : null}
        </div>
        {controls && !locked ? <div className="flex items-center gap-2">{controls}</div> : null}
      </div>
    </div>
  );
}

type Option = { id: string; title: string };

// Moving a team to another pool without dragging (touch pads, accessibility, any browser where dragging misbehaves).
function MoveControls({
  name, container, options, locked, labels, onMove,
}: {
  name: string; container: string; options: Option[]; locked: boolean; labels: PoolsBoardLabels; onMove: (target: string) => void;
}) {
  return (
    <>
      <select
        aria-label={fill(labels.moveTo, { team: name })}
        value={container}
        disabled={locked}
        onChange={(event) => onMove(event.target.value)}
        className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs disabled:opacity-40"
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.title}
          </option>
        ))}
      </select>
    </>
  );
}

function SortableTeam({ id, name, position, locked, handleLabel, controls, panel }: { panel?: string; id: string; name: string; position: number; locked: boolean; handleLabel: string; controls: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: locked });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <TeamCardView name={name} position={position} locked={locked} handleLabel={handleLabel} handleProps={{ ...attributes, ...listeners }} dimmed={isDragging} controls={controls} panel={panel} />
    </li>
  );
}

function PoolColumn({ id, title, ids, names, locked, labels, options, onMove, muted = false, colorIndex = null }: {
  colorIndex?: number | null;
  id: string; title: string; ids: string[]; names: Map<string, string>; locked: boolean; labels: PoolsBoardLabels;
  options: Option[]; onMove: (teamId: string, target: string) => void; muted?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={title}
      className={`flex flex-col overflow-hidden rounded-xl border shadow-sm ${muted ? "border-dashed bg-muted/30" : "min-h-24 bg-card"} ${isOver && !locked ? "ring-2 ring-court" : ""}`}
    >
      <header className={`flex items-baseline justify-between gap-2 px-3 py-2 ${muted ? "bg-muted text-muted-foreground" : poolColor(colorIndex).header}`}>
        <h3 className="font-display text-xl font-bold">{title}</h3>
        <span className="text-xs font-semibold opacity-80">{fill(ids.length === 1 ? labels.teamsOne : labels.teams, { count: ids.length })}</span>
      </header>
      <div className="flex flex-col gap-2 p-3">
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={locked}>
        <ul className="flex flex-col gap-2">
          {ids.map((teamId, index) => (
            <SortableTeam
              key={teamId}
              panel={muted ? undefined : poolColor(colorIndex).header}
              id={teamId}
              name={names.get(teamId) ?? "?"}
              position={index + 1}
              locked={locked}
              handleLabel={labels.handle}
              controls={
                <MoveControls
                  name={names.get(teamId) ?? "?"}
                  container={id}
                  options={options}
                  locked={locked}
                  labels={labels}
                  onMove={(target) => onMove(teamId, target)}
                />
              }
            />
          ))}
        </ul>
      </SortableContext>
      {ids.length === 0 ? <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">{labels.emptyPool}</p> : null}
      </div>
    </section>
  );
}

// how many teams ended up in another pool or at another place
function changedTeams(before: Record<string, string[]>, after: Record<string, string[]>): number {
  const place = (layout: Record<string, string[]>) => {
    const map = new Map<string, string>();
    for (const [container, ids] of Object.entries(layout)) ids.forEach((id, index) => map.set(id, `${container}:${index}`));
    return map;
  };
  const was = place(before);
  let count = 0;
  for (const [id, where] of place(after)) if (was.get(id) !== where) count++;
  return Math.max(1, count);
}

function PoolsBoardInner({ tournamentId, pools, teams, locked, labels, save, setMessage, setPending }: Omit<Props, "version"> & { setMessage: (m: Message) => void; setPending: (pending: boolean) => void }) {
  const [containers, setContainers] = useState<Containers>(() =>
    containersFromTeams(pools.map((p) => p.id), teams),
  );
  // the layout the server is believed to hold: sent with every change, refused if the server has moved on
  const [savedVersion, setSavedVersion] = useState(() => layoutVersion(containersFromTeams(pools.map((p) => p.id), teams)));
  const busy = useRef(false); // one save at a time: a second move waits until the first one is settled
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => setPending(pending), [pending, setPending]);

  const names = new Map(teams.map((team) => [team.id, team.name]));
  const titles = new Map<string, string>([[UNASSIGNED, labels.unassigned], ...pools.map((p): [string, string] => [p.id, p.name])]);

  const options: Option[] = [...pools.map((p) => ({ id: p.id, title: p.name })), { id: UNASSIGNED, title: labels.unassigned }];

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const nameOf = (id: unknown) => names.get(String(id)) ?? titles.get(String(id)) ?? String(id);

  function onDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
    setMessage(null);
  }

  function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const { active, over } = event;
    if (!over || locked) return;
    const teamId = String(active.id);
    const overId = String(over.id);

    // dropped on a pool: at the end of it; dropped on a team: at that team's place
    let target: string | null;
    let index: number;
    if (overId in containers) {
      target = overId;
      index = containers[overId].length;
    } else {
      target = containerOf(containers, overId);
      index = target === null ? 0 : containers[target].indexOf(overId);
    }
    if (target === null) return;

    commit(moveTeam(containers, teamId, target, index));
  }

  // move made with the menu (no dragging): the team goes to the end of the chosen pool
  function moveToContainer(teamId: string, target: string) {
    if (locked || !(target in containers)) return;
    commit(moveTeam(containers, teamId, target, containers[target].length));
  }

  // one path for every kind of move: instant feedback, then the server decides, and the old layout comes back on refusal
  function commit(next: Containers) {
    const previous = containers;
    if (sameLayout(previous, next) || busy.current) return;
    busy.current = true;

    setContainers(next); // instant feedback, then the server decides
    setMessage({ kind: "ok", text: labels.saving });
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof save>>;
      try {
        result = await save({ tournamentId, expected: savedVersion, items: toLayoutItems(next) });
      } catch {
        // the call itself failed (network, server error): go back and say so, never fail silently
        busy.current = false;
        setContainers(previous);
        setMessage({ kind: "error", text: labels.generic });
        return;
      }
      busy.current = false;
      if (result.ok) {
        setSavedVersion(layoutVersion(next));
        const n = changedTeams(previous, next);
        setMessage({ kind: "ok", text: (n === 1 ? labels.saved : labels.savedMany).replace("{n}", String(n)), done: true });
      } else if (result.error === "stale") {
        // the screen was out of date: nothing was written; reload the real layout instead of overwriting it
        setContainers(previous);
        setMessage({ kind: "error", text: labels.stale });
        router.refresh();
      } else {
        setContainers(previous); // nothing was changed on the server: go back to what it holds
        setMessage({ kind: "error", text: result.error === "matchesExist" ? labels.matchesExist : result.error === "invalid" ? labels.invalid : labels.generic });
      }
    });
  }

  const announcements = {
    onDragStart: ({ active }: { active: { id: unknown } }) => fill(labels.picked, { team: nameOf(active.id) }),
    onDragOver: ({ active, over }: { active: { id: unknown }; over: { id: unknown } | null }) =>
      over ? fill(String(over.id) in containers ? labels.movedInto : labels.movedOver, { team: nameOf(active.id), over: nameOf(over.id) }) : undefined,
    onDragEnd: ({ active }: { active: { id: unknown } }) => fill(labels.dropped, { team: nameOf(active.id) }),
    onDragCancel: () => labels.cancelled,
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{locked ? labels.locked : labels.hint}</p>
      {!locked ? <p className="sr-only">{labels.keyboardHelp}</p> : null}
      <DndContext
        id={`pools-board-${tournamentId}`}
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
        accessibility={{ announcements, screenReaderInstructions: { draggable: labels.keyboardHelp } }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {pools.map((pool, index) => (
            <PoolColumn key={pool.id} colorIndex={index} id={pool.id} title={pool.name} ids={containers[pool.id] ?? []} names={names} locked={locked} labels={labels} options={options} onMove={moveToContainer} />
          ))}
        </div>
        {/* not a pool: a holding area under the pools for teams that have none */}
        <PoolColumn id={UNASSIGNED} title={labels.unassigned} ids={containers[UNASSIGNED] ?? []} names={names} locked={locked} labels={labels} options={options} onMove={moveToContainer} muted />
        <DragOverlay>
          {activeId ? (
            <TeamCardView
              name={names.get(activeId) ?? "?"}
              position={(containers[containerOf(containers, activeId) ?? UNASSIGNED] ?? []).indexOf(activeId) + 1}
              locked={false}
              handleLabel={labels.handle}
              floating
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

export function PoolsBoard(props: Props) {
  const { version, ...rest } = props;
  const [message, setMessage] = useState<Message>(null);
  const [pending, setPending] = useState(false);
  const successShown = message?.kind === "ok" && message.done === true;
  // the success pill disappears by itself after 5 seconds; it lives here so the board rebuilt by the refresh keeps it
  useEffect(() => {
    if (!successShown) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [successShown]);

  return (
    <>
      <StatusToast message={message} success={successShown} pendingText={pending ? props.labels.saving : null} />
      <PoolsBoardInner key={version} {...rest} setMessage={setMessage} setPending={setPending} />
    </>
  );
}
