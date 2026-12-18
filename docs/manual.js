'use strict'

// Old guide bookmarks point to ordinary links so they still work without JavaScript.
function followMovedSection() {
  const target = document.getElementById(location.hash.slice(1))
  if (target instanceof HTMLAnchorElement && target.hash === location.hash) location.replace(target.href)
}

followMovedSection()
window.addEventListener('hashchange', followMovedSection)

const contents = document.querySelector('#contents')
const mobile = window.matchMedia('(max-width: 760px)')
const links = [...contents.querySelectorAll('a[href^="#"]')]
let current

function highlightSection() {
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
  const next = atEnd ? links.at(-1) : links.findLast(link =>
    document.getElementById(link.hash.slice(1)).getBoundingClientRect().top <= window.innerHeight / 4
  )
  if (current === next) return
  current?.removeAttribute('aria-current')
  next?.setAttribute('aria-current', 'location')
  current = next
}

function sizeContents() {
  contents.open = !mobile.matches
}

sizeContents()
mobile.addEventListener('change', sizeContents)
highlightSection()
window.addEventListener('resize', highlightSection)
window.addEventListener('scroll', highlightSection)
