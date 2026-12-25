import type { ChatScope, Note } from '@fixnote/core'
import type { Route } from '../../app/store'

export type ChatEmptyActionIcon =
  | 'summary'
  | 'tasks'
  | 'translate'
  | 'insights'
  | 'priority'
  | 'sparkles'
  | 'brief'
  | 'calendar'
  | 'folder'
  | 'clock'

export type ChatEmptyActionKey =
  | 'summarizeNote'
  | 'summarizeNotePrompt'
  | 'extractTasks'
  | 'extractTasksPrompt'
  | 'translateNote'
  | 'translateNotePrefill'
  | 'analyzeNote'
  | 'analyzeNotePrompt'
  | 'reviewDailyTasks'
  | 'reviewDailyTasksPrompt'
  | 'summarizeDaily'
  | 'summarizeDailyPrompt'
  | 'prioritizeDaily'
  | 'prioritizeDailyPrompt'
  | 'dailyFollowups'
  | 'dailyFollowupsPrompt'
  | 'summarizeLink'
  | 'summarizeLinkPrompt'
  | 'linkTakeaways'
  | 'linkTakeawaysPrompt'
  | 'relatedToLink'
  | 'relatedToLinkPrompt'
  | 'summarizeSkill'
  | 'summarizeSkillPrompt'
  | 'improveSkill'
  | 'improveSkillPrompt'
  | 'skillEdgeCases'
  | 'skillEdgeCasesPrompt'
  | 'skillTestPrompts'
  | 'skillTestPromptsPrompt'
  | 'summarizeFolder'
  | 'summarizeFolderPrompt'
  | 'folderTasks'
  | 'folderTasksPrompt'
  | 'folderInsights'
  | 'folderInsightsPrompt'
  | 'folderBrief'
  | 'folderBriefPrompt'
  | 'allTasks'
  | 'allTasksPrompt'
  | 'recapRecent'
  | 'recapRecentPrompt'
  | 'allInsights'
  | 'allInsightsPrompt'
  | 'organizeNotes'
  | 'organizeNotesPrompt'
  | 'recapDays'
  | 'recapDaysPrompt'
  | 'prioritizeToday'
  | 'prioritizeTodayPrompt'
  | 'summarizeLinks'
  | 'summarizeLinksPrompt'
  | 'groupLinks'
  | 'groupLinksPrompt'
  | 'findLinksPrefill'
  | 'findLinksPrefillText'
  | 'overviewSkills'
  | 'overviewSkillsPrompt'
  | 'auditSkills'
  | 'auditSkillsPrompt'
  | 'draftSkill'
  | 'draftSkillPrefill'

export interface ChatEmptyAction {
  id: string
  icon: ChatEmptyActionIcon
  /** i18n key suffix under `chat.emptyActions.*` for the concise visible label. */
  labelKey: `chat.emptyActions.${ChatEmptyActionKey}`
  /** i18n key suffix under `chat.emptyActions.*` for the prompt sent or prefilled. */
  textKey: `chat.emptyActions.${ChatEmptyActionKey}`
  /** `send` submits immediately; `prefill` seeds the composer so the user can finish (e.g. target language). */
  mode: 'send' | 'prefill'
}

export interface ChatEmptyContext {
  scope: ChatScope
  scopeMode: 'auto' | 'all'
  route: Route
  openNote?: Pick<Note, 'id' | 'type' | 'url' | 'skill'> | null
}

/**
 * Picks genuinely useful starter actions for the Assistant empty state based on the active
 * scope (`note`, `folder`, `all`), the currently open note kind (text, daily, link, skill),
 * and the current route (`today`, `links`, `skills`, `home`).
 */
export function buildChatEmptyActions({
  scope,
  scopeMode,
  route,
  openNote,
}: ChatEmptyContext): ChatEmptyAction[] {
  if (scope.kind === 'note') {
    const note = openNote?.id === scope.id ? openNote : null
    if (note?.type === 'daily') {
      return [
        {
          id: 'daily-tasks',
          icon: 'tasks',
          labelKey: 'chat.emptyActions.reviewDailyTasks',
          textKey: 'chat.emptyActions.reviewDailyTasksPrompt',
          mode: 'send',
        },
        {
          id: 'daily-summary',
          icon: 'summary',
          labelKey: 'chat.emptyActions.summarizeDaily',
          textKey: 'chat.emptyActions.summarizeDailyPrompt',
          mode: 'send',
        },
        {
          id: 'daily-prioritize',
          icon: 'priority',
          labelKey: 'chat.emptyActions.prioritizeDaily',
          textKey: 'chat.emptyActions.prioritizeDailyPrompt',
          mode: 'send',
        },
        {
          id: 'daily-followups',
          icon: 'insights',
          labelKey: 'chat.emptyActions.dailyFollowups',
          textKey: 'chat.emptyActions.dailyFollowupsPrompt',
          mode: 'send',
        },
      ]
    }
    if (note?.url) {
      return [
        {
          id: 'link-summary',
          icon: 'summary',
          labelKey: 'chat.emptyActions.summarizeLink',
          textKey: 'chat.emptyActions.summarizeLinkPrompt',
          mode: 'send',
        },
        {
          id: 'link-takeaways',
          icon: 'sparkles',
          labelKey: 'chat.emptyActions.linkTakeaways',
          textKey: 'chat.emptyActions.linkTakeawaysPrompt',
          mode: 'send',
        },
        {
          id: 'link-translate',
          icon: 'translate',
          labelKey: 'chat.emptyActions.translateNote',
          textKey: 'chat.emptyActions.translateNotePrefill',
          mode: 'prefill',
        },
        {
          id: 'link-related',
          icon: 'insights',
          labelKey: 'chat.emptyActions.relatedToLink',
          textKey: 'chat.emptyActions.relatedToLinkPrompt',
          mode: 'send',
        },
      ]
    }
    if (note?.skill) {
      return [
        {
          id: 'skill-summary',
          icon: 'summary',
          labelKey: 'chat.emptyActions.summarizeSkill',
          textKey: 'chat.emptyActions.summarizeSkillPrompt',
          mode: 'send',
        },
        {
          id: 'skill-improve',
          icon: 'sparkles',
          labelKey: 'chat.emptyActions.improveSkill',
          textKey: 'chat.emptyActions.improveSkillPrompt',
          mode: 'send',
        },
        {
          id: 'skill-edge-cases',
          icon: 'insights',
          labelKey: 'chat.emptyActions.skillEdgeCases',
          textKey: 'chat.emptyActions.skillEdgeCasesPrompt',
          mode: 'send',
        },
        {
          id: 'skill-tests',
          icon: 'tasks',
          labelKey: 'chat.emptyActions.skillTestPrompts',
          textKey: 'chat.emptyActions.skillTestPromptsPrompt',
          mode: 'send',
        },
      ]
    }
    return [
      {
        id: 'note-summary',
        icon: 'summary',
        labelKey: 'chat.emptyActions.summarizeNote',
        textKey: 'chat.emptyActions.summarizeNotePrompt',
        mode: 'send',
      },
      {
        id: 'note-tasks',
        icon: 'tasks',
        labelKey: 'chat.emptyActions.extractTasks',
        textKey: 'chat.emptyActions.extractTasksPrompt',
        mode: 'send',
      },
      {
        id: 'note-translate',
        icon: 'translate',
        labelKey: 'chat.emptyActions.translateNote',
        textKey: 'chat.emptyActions.translateNotePrefill',
        mode: 'prefill',
      },
      {
        id: 'note-insights',
        icon: 'insights',
        labelKey: 'chat.emptyActions.analyzeNote',
        textKey: 'chat.emptyActions.analyzeNotePrompt',
        mode: 'send',
      },
    ]
  }

  if (scope.kind === 'folder') {
    return [
      {
        id: 'folder-summary',
        icon: 'summary',
        labelKey: 'chat.emptyActions.summarizeFolder',
        textKey: 'chat.emptyActions.summarizeFolderPrompt',
        mode: 'send',
      },
      {
        id: 'folder-tasks',
        icon: 'tasks',
        labelKey: 'chat.emptyActions.folderTasks',
        textKey: 'chat.emptyActions.folderTasksPrompt',
        mode: 'send',
      },
      {
        id: 'folder-insights',
        icon: 'insights',
        labelKey: 'chat.emptyActions.folderInsights',
        textKey: 'chat.emptyActions.folderInsightsPrompt',
        mode: 'send',
      },
      {
        id: 'folder-brief',
        icon: 'brief',
        labelKey: 'chat.emptyActions.folderBrief',
        textKey: 'chat.emptyActions.folderBriefPrompt',
        mode: 'send',
      },
    ]
  }

  // `scope.kind === 'all'`: tailor to the active section when following context (`auto`).
  if (scopeMode === 'auto' && route.kind === 'today') {
    return [
      {
        id: 'today-tasks',
        icon: 'tasks',
        labelKey: 'chat.emptyActions.allTasks',
        textKey: 'chat.emptyActions.allTasksPrompt',
        mode: 'send',
      },
      {
        id: 'today-recap',
        icon: 'calendar',
        labelKey: 'chat.emptyActions.recapDays',
        textKey: 'chat.emptyActions.recapDaysPrompt',
        mode: 'send',
      },
      {
        id: 'today-prioritize',
        icon: 'priority',
        labelKey: 'chat.emptyActions.prioritizeToday',
        textKey: 'chat.emptyActions.prioritizeTodayPrompt',
        mode: 'send',
      },
      {
        id: 'today-insights',
        icon: 'insights',
        labelKey: 'chat.emptyActions.allInsights',
        textKey: 'chat.emptyActions.allInsightsPrompt',
        mode: 'send',
      },
    ]
  }

  if (scopeMode === 'auto' && route.kind === 'links') {
    return [
      {
        id: 'links-summary',
        icon: 'summary',
        labelKey: 'chat.emptyActions.summarizeLinks',
        textKey: 'chat.emptyActions.summarizeLinksPrompt',
        mode: 'send',
      },
      {
        id: 'links-group',
        icon: 'folder',
        labelKey: 'chat.emptyActions.groupLinks',
        textKey: 'chat.emptyActions.groupLinksPrompt',
        mode: 'send',
      },
      {
        id: 'links-find',
        icon: 'insights',
        labelKey: 'chat.emptyActions.findLinksPrefill',
        textKey: 'chat.emptyActions.findLinksPrefillText',
        mode: 'prefill',
      },
      {
        id: 'links-insights',
        icon: 'sparkles',
        labelKey: 'chat.emptyActions.allInsights',
        textKey: 'chat.emptyActions.allInsightsPrompt',
        mode: 'send',
      },
    ]
  }

  if (scopeMode === 'auto' && route.kind === 'skills') {
    return [
      {
        id: 'skills-overview',
        icon: 'summary',
        labelKey: 'chat.emptyActions.overviewSkills',
        textKey: 'chat.emptyActions.overviewSkillsPrompt',
        mode: 'send',
      },
      {
        id: 'skills-audit',
        icon: 'insights',
        labelKey: 'chat.emptyActions.auditSkills',
        textKey: 'chat.emptyActions.auditSkillsPrompt',
        mode: 'send',
      },
      {
        id: 'skills-draft',
        icon: 'sparkles',
        labelKey: 'chat.emptyActions.draftSkill',
        textKey: 'chat.emptyActions.draftSkillPrefill',
        mode: 'prefill',
      },
    ]
  }

  return [
    {
      id: 'all-tasks',
      icon: 'tasks',
      labelKey: 'chat.emptyActions.allTasks',
      textKey: 'chat.emptyActions.allTasksPrompt',
      mode: 'send',
    },
    {
      id: 'all-recap',
      icon: 'clock',
      labelKey: 'chat.emptyActions.recapRecent',
      textKey: 'chat.emptyActions.recapRecentPrompt',
      mode: 'send',
    },
    {
      id: 'all-insights',
      icon: 'insights',
      labelKey: 'chat.emptyActions.allInsights',
      textKey: 'chat.emptyActions.allInsightsPrompt',
      mode: 'send',
    },
    {
      id: 'all-organize',
      icon: 'sparkles',
      labelKey: 'chat.emptyActions.organizeNotes',
      textKey: 'chat.emptyActions.organizeNotesPrompt',
      mode: 'send',
    },
  ]
}
