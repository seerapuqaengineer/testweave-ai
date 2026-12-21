import type { QAProject } from '../types/qa';

/**
 * Formats a compact, token-bounded slice of a project's active Knowledge Base
 * so every AI endpoint (generation, discovery, self-healing) respects team rules,
 * locator priority, a11y/visual defaults, and coding conventions.
 */
export function formatKnowledgeBaseContext(
  project?: Pick<QAProject, 'knowledgeBase'> | null,
  options?: { moduleName?: string; maxEntries?: number },
): string {
  const kb = project?.knowledgeBase;
  if (!kb) return '';

  const maxEntries = options?.maxEntries ?? 16;
  const targetModule = options?.moduleName?.trim().toLowerCase();

  const lines: string[] = [];
  if (kb.summary?.trim()) {
    lines.push(`Domain Overview: ${kb.summary.trim().slice(0, 400)}`);
  }

  lines.push(`Locator Priority: ${kb.locatorPriority.join(' -> ')}`);
  lines.push(
    `Quality Gates: Accessibility=${kb.defaultA11yStandard}, VisualMaxDiffRatio=${kb.defaultVisualDiffRatio}`,
  );
  if (kb.codingStandards.customPromptNotes?.trim()) {
    lines.push(`Coding Notes: ${kb.codingStandards.customPromptNotes.trim().slice(0, 300)}`);
  }

  const activeEntries = kb.entries
    .filter((entry) => entry.enabled)
    .filter((entry) => {
      if (!targetModule || !entry.moduleName) return true;
      return entry.moduleName.trim().toLowerCase() === targetModule;
    })
    .slice(0, maxEntries);

  if (activeEntries.length > 0) {
    lines.push('Active Project Knowledge Rules:');
    for (const entry of activeEntries) {
      const scope = entry.routePattern
        ? ` [route: ${entry.routePattern}]`
        : entry.moduleName
          ? ` [module: ${entry.moduleName}]`
          : '';
      lines.push(`- (${entry.category})${scope} ${entry.title}: ${entry.content.slice(0, 240)}`);
    }
  }

  return lines.join('\n').slice(0, 3500);
}
