import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

const root = document.getElementById('root')!
try {
  createRoot(root).render(<React.StrictMode><App /></React.StrictMode>)
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  const safe = message.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character))
  root.innerHTML = `<main class="boot-error"><div class="boot-error-icon">!</div><h1>Unable to open this space</h1><p>${safe}</p><button onclick="location.reload()">Reload</button></main>`
}
