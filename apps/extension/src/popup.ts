import { APP_URL } from './config'
import { capture, clipPage, type Mode, missingContent, type PageCapture, textClip } from './extract'
import { type Answer, msg } from './messages'

const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
const form = document.querySelector('form') as HTMLFormElement
const title = element<HTMLTextAreaElement>('title')
const save = element<HTMLButtonElement>('save')
const status = element('status')
const connect = element('connect')
const options = () => chrome.runtime.openOptionsPage()

function notify(message: string, kind = '') {
  status.textContent = message
  status.dataset.kind = kind
}

function showReadError(page: PageCapture, reason: 'empty-post' | 'empty-page') {
  const key =
    page.readIssue === 'access'
      ? 'errorReadAccess'
      : page.readIssue === 'article'
        ? 'errorXArticle'
        : reason === 'empty-post'
          ? 'errorXContent'
          : 'errorNoContent'
  notify(msg(key), 'error')
}

function compose(page: PageCapture, tab: chrome.tabs.Tab, pro: boolean) {
  notify('')
  const url = new URL(page.url)
  element('source').textContent = url.host
  element('source').title = page.url
  title.value = page.title || url.host
  let blocked = false
  function resize() {
    title.rows = 1
    title.rows = Math.min(3, Math.ceil(title.scrollHeight / 25))
    save.disabled = blocked || !title.value.trim()
  }
  title.oninput = resize
  let mode: Mode = 'note'
  const picker = document.querySelector('fieldset') as HTMLFieldSetElement
  function render() {
    const raw = clipPage(page, mode)
    const link = pro ? raw : textClip(raw)
    const mediaOnly = !pro && raw.article && !link.article && !link.text?.trim()
    element('free-text').hidden = pro || !raw.article?.blocks.some((b) => !('runs' in b))
    const empty = missingContent(link)
    if (mediaOnly) notify(msg('mediaOnly'), 'error')
    else if (empty) showReadError(page, empty)
    else notify('')
    blocked = Boolean(mediaOnly)
    save.disabled = blocked || !title.value.trim()
    save.textContent = msg(empty && !mediaOnly ? 'tryAgain' : 'save')
    const body = link.article?.blocks.map((block) =>
      'runs' in block
        ? block.runs.map((r) => r.text).join('')
        : [`[${msg(block.type)}]`, block.alt].filter(Boolean).join(' '),
    )
    const byline = [link.article?.author, link.article?.date].filter(Boolean).join(' · ')
    const preview = empty
      ? page.url
      : link.selection ||
        (body ? [byline, ...body] : [link.description, link.text]).filter(Boolean).join('\n\n') ||
        page.url
    const excerpt = element('excerpt')
    excerpt.classList.toggle('quote', Boolean(link.selection))
    excerpt.classList.toggle('url', preview === page.url)
    excerpt.textContent = preview
    excerpt.scrollTop = 0
    const truncated = link.selection
      ? page.selection.length > 4000
      : link.article
        ? link.article.truncated
        : page.text.length > 60000 || page.description.length > 600
    element('trimmed').hidden = mode === 'link' || !truncated
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
    input.checked = input.value === 'note'
    input.onchange = () => {
      mode = input.value === 'link' ? 'link' : 'note'
      render()
    }
  }
  form.hidden = false
  resize()
  void document.fonts.ready.then(resize)
  render()
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (save.disabled) return
    title.readOnly = picker.disabled = save.disabled = true
    save.textContent = msg('saving')
    notify('')
    try {
      const empty = missingContent(clipPage(page, mode))
      if (empty) {
        const fresh = await capture(tab)
        if (!fresh || fresh.url !== page.url || missingContent(clipPage(fresh))) {
          showReadError(fresh ?? page, empty)
          return
        }
        if (title.value === page.title) title.value = fresh.title
        page = fresh
        render()
        save.textContent = msg('saving')
      }
      const link = clipPage({ ...page, title: title.value }, mode)
      const result = (await chrome.runtime.sendMessage({
        type: 'save',
        link,
        tabId: tab.id,
      })) as Answer
      if (result.ok) {
        form.hidden = true
        notify(msg(result.partial ? 'partial' : result.textOnly ? 'queuedFree' : 'queued'), 'done')
        element('open').hidden = false
      } else {
        notify(result.error || msg('errorFailed'), 'error')
        if (result.pairing === null) {
          form.hidden = true
          connect.hidden = false
        }
      }
    } catch {
      notify(msg('errorFailed'), 'error')
    } finally {
      title.readOnly = picker.disabled = save.disabled = false
      save.textContent = msg('tryAgain')
    }
  }
}

async function start() {
  document.documentElement.lang = chrome.i18n.getUILanguage()
  for (const node of document.querySelectorAll<HTMLElement>('[data-msg]'))
    node.textContent = msg(node.dataset.msg ?? '')
  title.setAttribute('aria-label', msg('editTitle'))
  element('options').title = msg('settings')
  element('options').setAttribute('aria-label', msg('settings'))
  element('options').onclick = connect.onclick = options
  element('open').onclick = () => chrome.tabs.create({ url: APP_URL })
  const { pairing } = (await chrome.runtime.sendMessage({ type: 'status' })) as Answer
  if (!pairing) {
    notify(msg('startBody'))
    connect.hidden = false
    return
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const page = await capture(tab)
  if (page && tab) compose(page, tab, pairing.pro === true)
  else notify(msg('errorPage'), 'error')
}
void start().catch(() => notify(msg('errorFailed'), 'error'))
