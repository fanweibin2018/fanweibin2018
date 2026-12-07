import { createContentLoader } from 'vitepress'

const groups = [
  { id: 'decisions', title: '澄清需求与做决策' },
  { id: 'learning', title: '学习技能与整理资料' },
  { id: 'development', title: '开发软件与游戏' },
  { id: 'web', title: '设计网站与撰写页面' },
  { id: 'writing', title: '写作改编与审稿' },
  { id: 'media', title: '制作与拆解影音' }
]

interface PromptSection {
  id: string
  title: string
  task: string
  aliases: string[]
  href: string
}

interface PromptEntry extends PromptSection {
  group: string
  sections: PromptSection[]
}

interface PromptCatalog {
  groups: typeof groups
  entries: PromptEntry[]
  favorites: { id: string; label: string; title: string; href: string }[]
}

declare const data: PromptCatalog
export { data }

function stringList(input: unknown): string[] {
  return Array.isArray(input) ? input.filter((item): item is string => typeof item === 'string') : []
}

export default createContentLoader('ai/prompts/*.md', {
  transform(pages): PromptCatalog {
    const favorites: (PromptCatalog['favorites'][number] & { order: number })[] = []
    const sectionIds = new Set<string>()
    const prompts = pages.filter(({ frontmatter }) => !frontmatter.redirectTo).map(({ url, frontmatter }) => {
      const href = url.replace(/\.html$/, '')
      const id = href.slice(href.lastIndexOf('/') + 1)
      const { title, group, description, aliases, sections, order } = frontmatter

      if (typeof title !== 'string' || typeof description !== 'string' || !groups.some((category) => category.id === group) ||
          !Array.isArray(sections) || !sections.length) {
        throw new Error(`Invalid prompt topic metadata in ${url}`)
      }

      const parts = sections.map((part): PromptSection => {
        if (!part || typeof part.id !== 'string' || !/^[a-z0-9-]+$/.test(part.id) ||
            typeof part.title !== 'string' || typeof part.task !== 'string' || sectionIds.has(part.id)) {
          throw new Error(`Invalid or repeated prompt section in ${url}`)
        }
        sectionIds.add(part.id)
        const sectionHref = `${href}#${part.id}`
        if (typeof part.favorite === 'string' && part.favorite) {
          favorites.push({
            id: part.id, title: part.title, label: part.favorite, href: sectionHref,
            order: typeof part.favoriteOrder === 'number' ? part.favoriteOrder : Number.MAX_SAFE_INTEGER
          })
        }
        return { id: part.id, title: part.title, task: part.task, aliases: stringList(part.aliases), href: sectionHref }
      })
      return {
        entry: {
          id, title, group, href, task: description, aliases: stringList(aliases), sections: parts
        },
        order: typeof order === 'number' ? order : Number.MAX_SAFE_INTEGER
      }
    })

    prompts.sort((a, b) => a.order - b.order || a.entry.title.localeCompare(b.entry.title, 'zh-CN'))
    favorites.sort((a, b) => a.order - b.order)
    return {
      groups, entries: prompts.map(({ entry }) => entry),
      favorites: favorites.map(({ id, label, title, href }) => ({ id, label, title, href }))
    }
  }
})
