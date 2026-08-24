import type { Category } from './types'

/**
 * Eight categories, deliberately. The chart palette has eight validated
 * categorical slots and hues are never cycled, so an eighth category is the
 * last one that can carry its own colour. Anything you add past these is drawn
 * in neutral grey — still tracked, just not colour-coded.
 */
export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'deep-work', label: 'Deep work', colorIndex: 0, bucket: 'focus', hint: 'Uninterrupted building, writing, designing, analysis — the work you would call the job.' },
  { id: 'meetings', label: 'Meetings', colorIndex: 1, bucket: 'collaborate', hint: 'Scheduled calls, standups, interviews, 1:1s, workshops.' },
  { id: 'comms', label: 'Comms', colorIndex: 2, bucket: 'collaborate', hint: 'Slack, email, code review, answering people, unscheduled back-and-forth.' },
  { id: 'planning', label: 'Planning', colorIndex: 3, bucket: 'focus', hint: 'Deciding what to do: roadmaps, triage, breaking down work, retros.' },
  { id: 'learning', label: 'Learning', colorIndex: 4, bucket: 'focus', hint: 'Reading, docs, courses, research, deliberate practice.' },
  { id: 'admin', label: 'Admin', colorIndex: 5, bucket: 'overhead', hint: 'Expenses, tickets, scheduling, paperwork, tool and account wrangling.' },
  { id: 'personal', label: 'Personal', colorIndex: 6, bucket: 'personal', hint: 'Errands, chores, family, friends, appointments, commuting.' },
  { id: 'rest', label: 'Rest', colorIndex: 7, bucket: 'restore', hint: 'Breaks, meals, exercise, naps, scrolling, TV, genuinely doing nothing.' },
]

export const BUCKET_LABELS: Record<Category['bucket'], string> = {
  focus: 'Focus',
  collaborate: 'Collaborate',
  overhead: 'Overhead',
  restore: 'Restore',
  personal: 'Personal',
}

export function categoryById(cats: Category[], id: string): Category | undefined {
  return cats.find((c) => c.id === id)
}

export function categoryLabel(cats: Category[], id: string): string {
  return categoryById(cats, id)?.label ?? id
}

/**
 * Keyword classifier used when no AI key is configured, and as the floor when
 * a call fails. Deliberately dumb — it beats dumping everything into one bucket.
 */
const KEYWORDS: Array<[string, RegExp]> = [
  ['meetings', /\b(meeting|call|standup|stand-up|sync|1:1|one on one|interview|presented|demo|workshop|zoom|huddle|all hands)\b/i],
  ['comms', /\b(slack|email|inbox|dm|messages?|replied|responding|code review|reviewed prs?|pull requests?|left comments)\b/i],
  ['planning', /\b(plan(?:ned|ning)?|roadmap|triage|prioriti|backlog|scoping|estimat|retro|sprint)\b/i],
  ['learning', /\b(read(?:ing)?|learn(?:ed|ing)?|course|tutorial|docs|documentation|studied|research(?:ed|ing)?|watched a talk)\b/i],
  ['deep-work', /\b(cod(?:ed|ing)|built|building|wrote|writing|implement|debug|refactor|design(?:ed|ing)|analy[sz]|drafted|fixed|shipped|prototyp)\b/i],
  ['admin', /\b(admin|expenses?|invoice|paperwork|tickets?|jira|scheduling|calendar|setup|configur|onboarding|forms?|taxes)\b/i],
  ['rest', /\b(break|nap|rest(?:ed|ing)?|lunch|breakfast|dinner|ate|gym|ran|running|workout|exercise|yoga|walk(?:ed|ing)?|scroll(?:ed|ing)?|youtube|netflix|tv|relax)\b/i],
  ['personal', /\b(errand|groceries|shopping|laundry|cleaned|chores|bank|appointment|doctor|dentist|commut|driv(?:e|ing)|train|friend|family|kids?)\b/i],
]

export function guessCategory(text: string): string {
  for (const [id, re] of KEYWORDS) if (re.test(text)) return id
  return 'deep-work'
}

/** Cues that something was an unplanned detour, for the no-AI path. */
const SIDE_QUEST_RE =
  /\b(side quest|got (?:side)?tracked|sidetracked|rabbit hole|distract|detour|ended up|instead of|somehow|accidentally|pulled into|derail|tangent|got sucked into|meant to|supposed to)\b/i

export function guessSideQuest(text: string): boolean {
  return SIDE_QUEST_RE.test(text)
}
