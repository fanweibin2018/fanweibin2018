import { createContentLoader } from 'vitepress'

const groups = [
  { id: 'decisions', title: '澄清需求与做决策' },
  { id: 'learning', title: '学习技能与整理资料' },
  { id: 'development', title: '开发软件与游戏' },
  { id: 'web', title: '设计网站与撰写页面' },
  { id: 'writing', title: '写作改编与审稿' },
  { id: 'media', title: '制作与拆解影音' }
]

interface PromptEntry {
  id: string
  title: string
  group: string
  task: string
  aliases: string[]
  href: string
}

interface PromptCatalog {
  groups: typeof groups
  entries: PromptEntry[]
  favorites: { id: string; label: string }[]
}

declare const data: PromptCatalog
export { data }

export default createContentLoader('ai/prompts/*.md', {
  transform(pages): PromptCatalog {
    const prompts = pages.map(({ url, frontmatter }) => {
      const href = url.replace(/\.html$/, '')
      const id = href.slice(href.lastIndexOf('/') + 1)
      const { title, group, description, aliases, favorite, favoriteOrder, order } = frontmatter

      if (typeof title !== 'string' || typeof description !== 'string' || !groups.some((category) => category.id === group)) {
        throw new Error(`Invalid prompt metadata in ${url}`)
      }

      return {
        entry: {
          id, title, group, href, task: description,
          aliases: Array.isArray(aliases) ? aliases.filter((alias): alias is string => typeof alias === 'string') : []
        },
        order: typeof order === 'number' ? order : Number.MAX_SAFE_INTEGER,
        favorite: typeof favorite === 'string' ? favorite : '',
        favoriteOrder: typeof favoriteOrder === 'number' ? favoriteOrder : Number.MAX_SAFE_INTEGER
      }
    })

    prompts.sort((a, b) => a.order - b.order || a.entry.title.localeCompare(b.entry.title, 'zh-CN'))
    const favorites = prompts.filter((prompt) => prompt.favorite)
      .sort((a, b) => a.favoriteOrder - b.favoriteOrder)
      .map(({ entry, favorite }) => ({ id: entry.id, label: favorite }))

    return { groups, favorites, entries: prompts.map(({ entry }) => entry) }
  }
})
