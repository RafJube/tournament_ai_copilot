"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { StatusToast } from "@/components/ui/status-toast";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import type { ReorderResult } from "@/app/organizer/[id]/schedule/actions";

export type SortableScheduleItem = { id: string; movable: boolean; summary: string; content: ReactNode };

export type SortableScheduleLabels = {
  hint: string;
  handle: string;
  fixed: string;
  recalculating: string;
  done: string; // "{n} match mis à jour"
  doneMany: string; // "{n} matchs mis à jour"
  doneNone: string;
  notMovable: string;
  invalid: string;
  stale: string;
  conflict: string;
  noRoom: string;
  dependency: string;
  noField: string;
  missingMigration: string;
  generic: string;
};

type Message = { kind: "ok" | "error"; text: string; done?: boolean } | null;

type Props = {
  tournamentId: string;
  version: string; // changes when the schedule changes: the list below is rebuilt, the message above is kept
  items: SortableScheduleItem[];
  labels: SortableScheduleLabels;
  reorder: (input: unknown) => Promise<ReorderResult>;
};

const fill = (text: string, values: Record<string, string>) => Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, v), text);

// The card (server-rendered: its forms are server actions) with a handle on its left. Only the handle drags.
function Row({ item, labels, floating = false, dimmed = false, handleProps }: {
  item: SortableScheduleItem; labels: SortableScheduleLabels; floating?: boolean; dimmed?: boolean; handleProps?: Record<string, unknown>;
}) {
  return (
    <div className={`flex items-start gap-2 ${dimmed ? "opacity-40" : ""} ${floating ? "rounded-lg bg-background shadow-lg" : ""}`}>
      {item.movable ? (
        <button
          type="button"
          aria-label={fill(labels.handle, { match: item.summary })}
          className="mt-3 flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md border text-muted-foreground hover:bg-muted"
          {...handleProps}
        >
          <span aria-hidden>⋮⋮</span>
        </button>
      ) : (
        // not applicable (in progress, finished or cancelled): no handle, an empty space keeps the cards aligned
        <span aria-hidden className="size-8 shrink-0" />
      )}
      <div className="min-w-0 flex-1">{item.content}</div>
    </div>
  );
}

function SortableRow({ item, labels }: { item: SortableScheduleItem; labels: SortableScheduleLabels }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !item.movable });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <Row item={item} labels={labels} dimmed={isDragging} handleProps={{ ...attributes, ...listeners }} />
    </li>
  );
}

function SortableList({ tournamentId, items, labels, reorder, setMessage, pendingLabel }: Omit<Props, "version"> & { setMessage: (m: Message) => void; pendingLabel: (pending: boolean) => void }) {
  const [ids, setIds] = useState(() => items.map((item) => item.id));
  const [activeId, setActiveId] = useState<string | null>(null);
  const busy = useRef(false); // one reordering at a time
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => pendingLabel(pending), [pending, pendingLabel]);

  const byId = new Map(items.map((item) => [item.id, item]));
  const movable = new Set(items.filter((item) => item.movable).map((item) => item.id));

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const { active, over } = event;
    if (!over || active.id === over.id || busy.current) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;

    const previous = ids;
    const next = arrayMove(ids, from, to);
    // the order sent is the new order of the matches that can move (a started or finished match stays put)
    const order = next.filter((id) => movable.has(id));
    if (order.join() === previous.filter((id) => movable.has(id)).join()) return;

    busy.current = true;
    setIds(next); // instant feedback on the order; the times come back from the server
    setMessage({ kind: "ok", text: labels.recalculating });
    startTransition(async () => {
      let answer: ReorderResult;
      try {
        answer = await reorder({ tournamentId, order });
      } catch {
        busy.current = false;
        setIds(previous);
        setMessage({ kind: "error", text: labels.generic });
        return;
      }
      busy.current = false;
      if (answer.ok) {
        const text = answer.updated === 0 ? labels.doneNone : (answer.updated === 1 ? labels.done : labels.doneMany).replace("{n}", String(answer.updated));
        setMessage({ kind: "ok", text, done: true });
        router.refresh(); // the list is re-read: new order, new times, new fields
      } else {
        setIds(previous); // nothing was written: back to what the server holds
        setMessage({ kind: "error", text: labels[answer.error] + (answer.detail ? ` [${answer.detail}]` : "") });
        if (answer.error === "stale") router.refresh(); // the schedule changed since this list was drawn: re-read it
      }
    });
  }

  const active = activeId ? byId.get(activeId) : undefined;

  return (
    <>
      <DndContext
        id={`schedule-list-${tournamentId}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(event) => { setActiveId(String(event.active.id)); setMessage(null); }}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-3">
            {ids.map((id) => {
              const item = byId.get(id);
              return item ? <SortableRow key={id} item={item} labels={labels} /> : null;
            })}
          </ul>
        </SortableContext>
        <DragOverlay>{active ? <Row item={active} labels={labels} floating /> : null}</DragOverlay>
      </DndContext>
    </>
  );
}

export function SortableSchedule(props: Props) {
  const { version, ...rest } = props;
  const [message, setMessage] = useState<Message>(null);
  const [pending, setPending] = useState(false);
  const { labels } = props;

  // the success pill disappears by itself after 5 seconds; it lives here so the list rebuilt by the refresh keeps it
  const successShown = message?.kind === "ok" && message.done === true;
  useEffect(() => {
    if (!successShown) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [successShown]);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{labels.hint}</p>
      <StatusToast message={message} success={successShown} pendingText={pending ? labels.recalculating : null} />
      <SortableList key={version} {...rest} setMessage={setMessage} pendingLabel={setPending} />
    </div>
  );
}
