<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'
import { data as catalog } from '../../../ai/prompts.data'

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

const query = ref('')
const selectedGroup = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const terms = computed(() => normalize(query.value).trim().split(/\s+/).filter(Boolean))
const indexedEntries = catalog.entries.map(entry => {
  const topic = normalize([entry.title, entry.task].join(' '))
  const aliases = normalize(entry.aliases.join(' '))
  const sections = entry.sections.map(section => ({
    section,
    text: normalize([section.title, section.task, ...section.aliases].join(' '))
  }))
  return { entry, topic, aliases, sections }
})

const matches = computed(() => {
  const keywords = terms.value
  return indexedEntries.flatMap(({ entry, topic, aliases, sections }) => {
    if (selectedGroup.value && entry.group !== selectedGroup.value) return []

    const matchingSections = keywords.length ? sections.filter(({ text }) =>
      keywords.every(term => text.includes(term) || topic.includes(term))
      && keywords.some(term => text.includes(term))
    ).map(({ section }) => section) : []
    const topicMatches = keywords.every(term => topic.includes(term) || aliases.includes(term))

    return topicMatches || matchingSections.length ? [{ ...entry, matchingSections }] : []
  })
})

const visibleGroups = computed(() => catalog.groups
  .map(group => ({ ...group, entries: matches.value.filter(entry => entry.group === group.id) }))
  .filter(group => group.entries.length)
)

const showFavorites = computed(() => !terms.value.length && !selectedGroup.value && catalog.favorites.length > 0)

function clearSearch() {
  query.value = ''
  searchInput.value?.focus()
}

function resetFilters() {
  selectedGroup.value = ''
  clearSearch()
}
</script>

<template>
  <div class="prompt-library">
    <header class="library-header">
      <h1>AI 资源库</h1>
      <p>按专题浏览，打开后选择要复制的提示词。</p>
    </header>

    <div class="search-row" role="search" aria-label="提示词搜索">
      <label for="prompt-library-search" class="visually-hidden">搜索提示词</label>
      <input
        id="prompt-library-search"
        ref="searchInput"
        v-model="query"
        type="search"
        placeholder="搜索任务、工具或旧标题，如「间隔复习」"
        autocomplete="off"
        @keydown.esc="clearSearch"
      />
      <button v-if="query" type="button" @click="clearSearch">清除</button>
    </div>

    <div class="library-layout">
      <aside class="topic-filter" aria-labelledby="prompt-library-topics">
        <h2 id="prompt-library-topics">任务分类</h2>
        <div class="topic-buttons">
          <button type="button" :aria-pressed="selectedGroup === ''" @click="selectedGroup = ''">全部任务</button>
          <button
            v-for="group in catalog.groups"
            :key="group.id"
            type="button"
            :aria-pressed="selectedGroup === group.id"
            @click="selectedGroup = group.id"
          >{{ group.title }}</button>
        </div>
      </aside>

      <div class="library-results">
        <nav v-if="showFavorites" class="favorites" aria-labelledby="prompt-library-favorites">
          <h2 id="prompt-library-favorites">常用提示词</h2>
          <ul>
            <li v-for="entry in catalog.favorites" :key="entry.id">
              <a :href="withBase(entry.href)" :title="entry.title">
                {{ entry.label }}<span aria-hidden="true">→</span>
              </a>
            </li>
          </ul>
        </nav>

        <p class="result-count" role="status">找到 {{ matches.length }} 个提示词专题</p>

        <div v-if="!matches.length" class="empty-results">
          <p>没有符合条件的专题。</p>
          <button type="button" @click="resetFilters">重置筛选</button>
        </div>

        <section v-for="group in visibleGroups" :key="group.id" class="prompt-group" :aria-labelledby="`prompt-group-${group.id}`">
          <h2 :id="`prompt-group-${group.id}`">{{ group.title }}</h2>
          <ul class="prompt-list">
            <li v-for="entry in group.entries" :key="entry.id">
              <div class="topic-entry-heading">
                <a :href="withBase(entry.href)">{{ entry.title }}</a>
                <small v-if="entry.sections.length > 1" class="topic-entry-count">{{ entry.sections.length }} 条</small>
              </div>
              <p v-if="entry.task">{{ entry.task }}</p>
              <ul v-if="entry.matchingSections.length" class="matching-prompts" aria-label="匹配的提示词">
                <li v-for="section in entry.matchingSections" :key="section.id">
                  <a :href="withBase(section.href)">{{ section.title }}</a>
                </li>
              </ul>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.prompt-library {
  width: min(1088px, 100%);
  margin-inline: auto;
  padding: 54px clamp(20px, 4vw, 48px) 72px;
  color: var(--vp-c-text-1);
}

.library-header {
  padding-left: 20px;
  border-left: 3px solid var(--vp-c-brand-1);
  margin-bottom: 28px;
}

.library-header h1 {
  font-size: clamp(34px, 5vw, 48px);
  font-weight: 720;
  line-height: 1.22;
  letter-spacing: -0.025em;
}

.library-header p {
  margin-top: 10px;
  color: var(--vp-c-text-2);
  line-height: 1.65;
}

.search-row {
  display: flex;
  gap: 8px;
  padding: 6px 8px 6px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);
}

.search-row:focus-within { border-color: var(--vp-c-brand-1); }

.search-row input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  color: var(--vp-c-text-1);
  outline: none;
}

.search-row input::-webkit-search-cancel-button { display: none; }

.search-row button,
.empty-results button {
  flex: 0 0 auto;
  min-height: 44px;
  padding-inline: 12px;
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.library-layout {
  display: grid;
  grid-template-columns: minmax(170px, 215px) minmax(0, 1fr);
  gap: clamp(24px, 5vw, 56px);
  align-items: start;
  margin-top: 30px;
}

.topic-filter h2,
.favorites h2 {
  margin-bottom: 12px;
  font-size: 15px;
  font-weight: 660;
  color: var(--vp-c-text-2);
}

.topic-buttons {
  display: grid;
  gap: 3px;
}

.topic-buttons button {
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 7px;
  text-align: start;
  line-height: 1.4;
}

.topic-buttons button:hover { background: var(--vp-c-bg-soft); }

.topic-buttons button[aria-pressed='true'] {
  border-color: var(--vp-c-brand-soft);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-weight: 650;
}

.favorites {
  margin-bottom: 24px;
  padding: 14px 16px 10px;
  border-radius: 9px;
  background: var(--vp-c-bg-soft);
}

.favorites ul {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 18px;
}

.favorites a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding: 4px 1px;
  color: var(--vp-c-brand-1);
  font-weight: 600;
  line-height: 1.55;
}

.result-count {
  margin-bottom: 12px;
  color: var(--vp-c-text-2);
  font-size: 14px;
}

.empty-results {
  padding: 18px 20px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  color: var(--vp-c-text-2);
}

.empty-results button { padding-inline: 0; }

.prompt-group + .prompt-group { margin-top: 36px; }

.prompt-group h2 {
  padding-bottom: 9px;
  border-bottom: 1px solid var(--vp-c-divider);
  font-size: clamp(19px, 3vw, 23px);
  font-weight: 690;
  line-height: 1.5;
}

.prompt-list > li {
  padding: 8px 0 12px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.topic-entry-heading {
  display: flex;
  align-items: baseline;
  column-gap: 8px;
  flex-wrap: wrap;
}

.topic-entry-count {
  color: var(--vp-c-text-2);
  white-space: nowrap;
}

.prompt-list a {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  color: var(--vp-c-brand-1);
  font-weight: 650;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.prompt-list > li p {
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.matching-prompts {
  display: grid;
  margin-top: 6px;
  padding-inline-start: 12px;
  border-inline-start: 2px solid var(--vp-c-divider);
}

.matching-prompts a {
  min-height: 32px;
  font-size: 14px;
  font-weight: 550;
}

.prompt-library a:hover,
.prompt-library button:hover { text-decoration: underline; }

.prompt-library a:focus-visible,
.prompt-library button:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 767px) {
  .prompt-library { padding-block: 34px 54px; }
  .library-layout { grid-template-columns: minmax(0, 1fr); gap: 20px; }
  .topic-buttons { display: flex; flex-wrap: wrap; gap: 6px; }
  .topic-buttons button { border-color: var(--vp-c-divider); }
}

@media (max-width: 479px) {
  .favorites ul { grid-template-columns: minmax(0, 1fr); }
}
</style>
