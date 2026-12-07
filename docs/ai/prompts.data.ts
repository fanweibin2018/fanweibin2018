import { createContentLoader } from 'vitepress'
import { buildPromptCatalog, type PromptCatalog } from '../.vitepress/prompt-catalog.mts'

declare const data: PromptCatalog
export { data }

export default createContentLoader('ai/prompts/*.md', { transform: buildPromptCatalog })
