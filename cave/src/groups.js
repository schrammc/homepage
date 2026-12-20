// Tool groups on the HUD: one button for several tools, so the bar stays narrow as tools are added. Clicking the
// button or pressing its key opens the group: its tools stand in a stack above the button, the first highlighted.
// The key again moves the highlight on, round the stack; after GROUP_CHOOSES_AFTER without a press the highlighted
// tool is chosen. A click on a tool in the stack chooses it at once. Escape, the button again or choosing any other
// tool closes the group without choosing. Groups are data (a `group` entry in TOOLS, hud.js); nothing here knows
// which tools they hold. Times are the page's clock (performance.now), not cave time, as the HUD is not the cave's.

export const GROUP_CHOOSES_AFTER = 2500;

// The open group: { group (its name), tools (its tools' names, in stack order), highlight (an index), since (when
// the highlight last moved) }, or null
let open = null;

export const openGroup = () => open;

const opened = (entry, now) => ({ group: entry.group, tools: entry.tools.map(({ tool }) => tool), highlight: 0, since: now });

// The group's button was clicked: open it, or close it if it is open
export function clickGroup(entry, now) {
  open = open?.group === entry.group ? null : opened(entry, now);
}

// The group's key was pressed: open it, or move the highlight on
export function pressGroup(entry, now) {
  if (open?.group !== entry.group) { open = opened(entry, now); return; }
  open.highlight = (open.highlight + 1) % open.tools.length;
  open.since = now;
}

// The pointer rests on a tool in the stack: it is the highlighted one, and the wait starts again
export function highlightInGroup(index, now) {
  if (!open || open.highlight === index) return;
  open.highlight = index;
  open.since = now;
}

export function closeGroup() { open = null; }

// The tool to choose now that the wait is over, or null; closes the group when it gives one
export function groupDue(now) {
  if (!open || now - open.since < GROUP_CHOOSES_AFTER) return null;
  const tool = open.tools[open.highlight];
  open = null;
  return tool;
}

// How far the wait has gone, from 0 to 1, for the HUD to show
export const groupWaited = now => (open ? Math.min(1, (now - open.since) / GROUP_CHOOSES_AFTER) : 0);
