export const PRIORITIES = ['1 Urgent', '2 High', '3 Normal', '4 Low'] as const;
/** 1 is Urgent, 4 is Low. */
export type Priority = 1 | 2 | 3 | 4;
export const URGENT: Priority = 1;

export const STATUSES = ['filed', 'queued', 'active', 'for_you', 'blocked', 'merged', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

/** What the runner needs to know about a work item to decide what happens to it. */
export interface WorkItem {
  /** The note's file name without `.md`, which is also how other items link to it. */
  name: string;
  status: Status;
  ready: boolean;
  dropped: boolean;
  paused: boolean;
  priority: Priority;
  /** Names of the items this one depends on. */
  dependsOn: string[];
  /** YYYY-MM-DD, or null if the note has no usable date. */
  created: string | null;
  /** Changed in the last 30 seconds, so a person may still be editing it. */
  recentlyEdited: boolean;
}

/** In the queue, or about to be: a filed item joins as soon as `ready` is ticked. */
export function isQueued(item: WorkItem): boolean {
  return item.status === 'queued' || (item.status === 'filed' && item.ready && !item.dropped);
}

export function isDropped(item: WorkItem): boolean {
  return item.status === 'dropped' || (item.dropped && item.status !== 'merged');
}
