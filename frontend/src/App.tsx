import { useEffect, useRef, useState } from 'react'
import {
  Archive, ArrowLeft, Check, ChevronRight, Download, File, FileAudio, FileCode2, FileText,
  Cloud, Coffee, Flower2, Folder, FolderPlus, Gift, Heart, Image as ImageIcon, LogIn, LogOut, MoreHorizontal, Pencil, Share2, Sparkles, Star, Sun, Trash2, Upload,
} from 'lucide-react'
import type { IndexData, PathItem, ServerData } from './types'

function readServerData(): ServerData | null {
  const node = document.getElementById('index-data')
  // HTMLTemplateElement.content is more reliable than textContent in Safari.
  const raw = (node instanceof HTMLTemplateElement ? node.innerHTML : node?.textContent ?? '').trim()
  try {
    if (!raw || raw === '__INDEX_DATA__') throw new Error('Dump data placeholder was not replaced')
    const binary = atob(raw)
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    return JSON.parse(new TextDecoder('utf-8').decode(bytes)) as ServerData
  } catch (error) {
    console.error('Dump UI boot failed', error)
    return null
  }
}
const DATA = readServerData() as ServerData | null
const imageExt = /\.(jpg|jpeg|png|gif|webp|avif|bmp|svg)$/i
const videoExt = /\.(mp4|webm|mov|m4v|ogv)$/i
const audioExt = /\.(mp3|wav|ogg|m4a|flac)$/i
const knownExt = /\.(md|txt|json|js|ts|css|html|rs|toml|pdf|doc|docx|xls|xlsx|zip|tar|gz)$/i
const cuteIcons = [Heart, Sparkles, Star, Cloud, Flower2, Gift, Coffee, Sun]
const pathUrl = (path: string) => {
  if (!DATA) throw new Error('Dump data is unavailable')
  const prefix = DATA.uri_prefix.endsWith('/') ? DATA.uri_prefix : `${DATA.uri_prefix}/`
  const cleanPath = path.replace(/^\/+/, '')
  return new URL(`${prefix}${cleanPath}`, location.origin).toString()
}
const fileUrl = (name: string) => pathUrl(`${DATA?.href.replace(/^\/+|\/+$/g, '') ?? ''}/${name.split('/').map(encodeURIComponent).join('/')}`)
const baseUrl = () => pathUrl(DATA?.href ?? '/')
const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`
const formatDate = (time: number) => time ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(time) : '—'
const isDir = (item: PathItem) => item.path_type.endsWith('Dir')
const iconFor = (item: PathItem) => isDir(item) ? Folder : imageExt.test(item.name) ? ImageIcon : videoExt.test(item.name) ? File : audioExt.test(item.name) ? FileAudio : /\.(md|txt|json|js|ts|css|html|rs|toml)$/i.test(item.name) ? FileCode2 : FileText
const cuteIconFor = (name: string) => {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) hash = (hash * 31 + name.charCodeAt(index)) | 0
  return cuteIcons[Math.abs(hash) % cuteIcons.length]
}

function Breadcrumb({ data }: { data: IndexData }) {
  const parts = data.href.split('/').filter(Boolean)
  return <div className="breadcrumb"><a href={data.uri_prefix}>Home</a>{parts.map((part, i) => <span className="crumb" key={part}><ChevronRight size={13}/><a href={`${data.uri_prefix}${parts.slice(0, i + 1).map(encodeURIComponent).join('/')}/`}>{part}</a></span>)}</div>
}

function FolderPreview({ item }: { item: PathItem }) {
  const [children, setChildren] = useState<PathItem[]>([])
  useEffect(() => {
    let active = true
    fetch(`${fileUrl(item.name)}/?json`).then((response) => response.ok ? response.json() : null).then((json: { paths?: PathItem[] } | null) => {
      if (active) setChildren((json?.paths ?? []).filter((child) => imageExt.test(child.name)).slice(0, 4))
    }).catch(() => undefined)
    return () => { active = false }
  }, [item.name])
  return <div className="folder-preview"><div className="folder-thumbs">{children.map((child) => <img key={child.name} src={`${fileUrl(item.name)}/${encodeURIComponent(child.name)}`} alt="" loading="lazy"/>)}{children.length === 0 && <Folder size={38} strokeWidth={1.6}/>}</div><span className="folder-label">{item.name}</span></div>
}

function Preview({ item }: { item: PathItem }) {
  if (isDir(item)) return <FolderPreview item={item}/>
  if (imageExt.test(item.name)) return <img className="media-preview" loading="lazy" src={fileUrl(item.name)} alt={item.name} />
  if (videoExt.test(item.name)) return <VideoPreview item={item}/>
  const Icon = cuteIconFor(item.name)
  return <div className="file-preview"><Icon size={42} strokeWidth={1.35}/><span className="cute-file-label">{item.name}</span></div>
}

function VideoPreview({ item }: { item: PathItem }) {
  const [failed, setFailed] = useState(false)
  const url = fileUrl(item.name)
  if (failed) return <a className="file-preview video-fallback" href={url}><Cloud size={42} strokeWidth={1.35}/><span>OPEN VIDEO</span></a>
  return <video className="media-preview video-preview" controls playsInline preload="metadata" src={url} onError={() => setFailed(true)} />
}

function ActionMenu({ item, index, onDelete, onMove }: { item: PathItem; index: number; onDelete: (i: number) => void; onMove: (i: number) => void }) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const url = fileUrl(item.name) + (isDir(item) ? '/' : '')
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return <div ref={menuRef} className="menu-wrap" onClick={(event) => { event.preventDefault(); event.stopPropagation() }}><button className="ghost-icon" onClick={() => setOpen((value) => !value)} aria-label="Actions"><MoreHorizontal size={18}/></button>{open && <div className="action-menu">
    <a href={isDir(item) ? `${url}?zip` : url} download><Download size={15}/> Download</a>
    {!isDir(item) && <a href={`${url}?view`}><Pencil size={15}/> Open</a>}
    {item.allow_delete && <button onClick={() => onMove(index)}><Pencil size={15}/> Rename</button>}
    {item.allow_delete && <button className="danger-text" onClick={() => onDelete(index)}><Trash2 size={15}/> Delete</button>}
  </div>}</div>
}

function UploadPanel({ data, onDone }: { data: IndexData; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploads, setUploads] = useState<{name: string; progress: number; done: boolean}[]>([])
  const upload = (file: File) => {
    const index = uploads.length
    setUploads((old) => [...old, { name: file.name, progress: 0, done: false }])
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', fileUrl(file.name))
    xhr.upload.onprogress = (event) => event.lengthComputable && setUploads((old) => old.map((u, i) => i === index ? {...u, progress: event.loaded / event.total * 100} : u))
    xhr.onload = () => { setUploads((old) => old.map((u, i) => i === index ? {...u, progress: 100, done: true} : u)); onDone() }
    xhr.onerror = () => setUploads((old) => old.map((u, i) => i === index ? {...u, done: false} : u))
    xhr.send(file)
  }
  return <><input ref={input} hidden type="file" multiple accept="image/*,video/*,audio/*" onChange={(e) => Array.from(e.target.files ?? []).forEach(upload)}/><button className="primary-button upload-button" aria-label="Upload" title="Upload" onClick={() => input.current?.click()}><Upload size={20}/></button>{uploads.length > 0 && <div className="upload-popover">{uploads.map((upload) => <div className="upload-row" key={upload.name}><span>{upload.done ? <Check size={15}/> : <Upload size={15}/>}</span><div><b>{upload.name}</b><div className="progress"><i style={{width: `${upload.progress}%`}}/></div></div><small>{Math.round(upload.progress)}%</small></div>)}</div>}</>
}

function NewFolderButton({ onDone }: { onDone: () => void }) {
  const createFolder = async () => {
    const name = prompt('Folder name')?.trim()
    if (!name) return
    const target = fileUrl(name.split('/').map(encodeURIComponent).join('/'))
    const response = await fetch(target, { method: 'MKCOL' })
    if (!response.ok) {
      alert((await response.text()) || 'Could not create folder')
      return
    }
    onDone()
  }
  return <button className="ghost-button folder-add-button" aria-label="New folder" title="New folder" onClick={createFolder}><FolderPlus size={19}/></button>
}

function PhotoViewer({ photos, initial, onClose }: { photos: PathItem[]; initial: number; onClose: () => void }) {
  const [index, setIndex] = useState(initial)
  const photo = photos[index]
  const url = fileUrl(photo.name)
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1))
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(photos.length - 1, value + 1))
    }
    window.addEventListener('keydown', onKey)
    document.body.classList.add('viewer-open')
    return () => { window.removeEventListener('keydown', onKey); document.body.classList.remove('viewer-open') }
  }, [onClose, photos.length])

  const share = async () => {
    if (navigator.share) await navigator.share({ url, title: 'Photo' })
    else await navigator.clipboard?.writeText(url)
  }

  return <div className="photo-viewer" role="dialog" aria-label="Photo viewer">
    <header className="viewer-top"><button className="viewer-back" onClick={onClose}><ArrowLeft size={20}/><span>Back</span></button><span className="viewer-count">{index + 1} / {photos.length}</span><div className="viewer-actions"><button onClick={share} aria-label="Share"><Share2 size={18}/></button><a href={url} download aria-label="Download"><Download size={18}/></a></div></header>
    <main className="viewer-stage" onTouchStart={(event) => { const touch = event.changedTouches[0]; touchStart.current = { x: touch.clientX, y: touch.clientY } }} onTouchEnd={(event) => { if (!touchStart.current) return; const touch = event.changedTouches[0]; const dx = touch.clientX - touchStart.current.x; const dy = touch.clientY - touchStart.current.y; touchStart.current = null; if (Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx) * 1.25) onClose(); else if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.25) setIndex((value) => Math.max(0, Math.min(photos.length - 1, value + (dx < 0 ? 1 : -1)))) }}><button className="viewer-arrow left" disabled={index === 0} onClick={() => setIndex((value) => value - 1)}>‹</button><img src={url} alt="" draggable={false}/><button className="viewer-arrow right" disabled={index === photos.length - 1} onClick={() => setIndex((value) => value + 1)}>›</button></main>
    <nav className="thumbnail-rail" aria-label="Photo thumbnails">{photos.map((item, photoIndex) => <button className={photoIndex === index ? 'selected' : ''} key={item.name} onClick={() => setIndex(photoIndex)}><img src={fileUrl(item.name)} alt="" loading="lazy"/></button>)}</nav>
  </div>
}

function Gallery({ data }: { data: IndexData }) {
  const [viewer, setViewer] = useState<number | null>(null)
  const photos = data.paths.filter((item) => imageExt.test(item.name))
  const deleteItem = async (index: number) => { if (!confirm(`Delete ${data.paths[index].name}?`)) return; await fetch(fileUrl(data.paths[index].name), { method: 'DELETE' }); location.reload() }
  const moveItem = async (index: number) => { const name = prompt('New name', data.paths[index].name); if (!name || name === data.paths[index].name) return; await fetch(fileUrl(data.paths[index].name), { method: 'MOVE', headers: { Destination: fileUrl(name) } }); location.reload() }
  return <>
    <div className="gallery-toolbar"><Breadcrumb data={data}/><span>{photos.length} photos</span></div>
    <div className="file-grid">{data.paths.map((item, index) => <article className={`file-card ${isDir(item) ? 'folder-card' : imageExt.test(item.name) ? 'photo-card' : 'other-card'}`} key={item.name} onClick={() => imageExt.test(item.name) ? setViewer(photos.findIndex((photo) => photo.name === item.name)) : undefined}><a className="preview-link" href={isDir(item) ? `${fileUrl(item.name)}/` : undefined} onClick={(event) => imageExt.test(item.name) && event.preventDefault()}><Preview item={item}/><span className="object-menu-overlay"><ActionMenu item={item} index={index} onDelete={deleteItem} onMove={moveItem}/></span></a><div className="file-info"><div className="file-title"><a href={isDir(item) ? `${fileUrl(item.name)}/` : fileUrl(item.name)}>{item.name}</a></div></div></article>)}</div>
    {data.paths.length === 0 && <div className="empty-state"><ImageIcon size={28}/><b>No photos yet</b><span>Upload something new to see it here.</span></div>}
    {viewer !== null && <PhotoViewer photos={photos} initial={viewer} onClose={() => setViewer(null)}/>} 
  </>
}

function Editor({ data }: { data: Extract<ServerData, {kind: 'Edit' | 'View'}> }) { return <div className="editor-page"><div className="editor-head"><a href={data.uri_prefix}>← Library</a><span>{data.href}</span></div>{data.editable ? <textarea className="editor" readOnly={data.kind === 'View' || !data.allow_upload} defaultValue="Loading…" onFocus={async (e) => { if (e.currentTarget.value !== 'Loading…') return; e.currentTarget.value = await (await fetch(baseUrl())).text() }}/> : <iframe title="File preview" src={baseUrl()}/>}</div> }

export function App() {
  if (!DATA) return <main className="boot-error"><div className="boot-error-icon">!</div><h1>Unable to open this space</h1><p>The page data was not decoded. Refresh the page or check the dump asset build.</p><button onClick={() => location.reload()}>Reload</button></main>
  if (DATA.kind !== 'Index') return <main className="app"><Editor data={DATA}/></main>
  const data = DATA as IndexData
  return <main className="app"><nav className="topbar"><div className="brand"><span className="brand-mark">✦</span><b>dump</b></div><Breadcrumb data={data}/><div className="top-actions"><NewFolderButton onDone={() => location.reload()}/><UploadPanel data={data} onDone={() => location.reload()}/>{data.auth && (data.user ? <button className="ghost-button" onClick={() => fetch(baseUrl(), {method: 'LOGOUT'}).then(() => location.reload())}><LogOut size={16}/></button> : <button className="ghost-button" onClick={() => fetch(`${baseUrl()}?login`, {method: 'CHECKAUTH'}).then(() => location.reload())}><LogIn size={16}/></button>)}</div></nav><section className="content"><Gallery data={data}/></section><nav className="mobile-bar"><button><Folder size={18}/><span>Browse</span></button><NewFolderButton onDone={() => location.reload()}/><UploadPanel data={data} onDone={() => location.reload()}/><button><Archive size={18}/><span>Archive</span></button></nav></main>
}
