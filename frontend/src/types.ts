export type PathType = 'Dir' | 'SymlinkDir' | 'File' | 'SymlinkFile'
export type PathItem = {
  path_type: PathType; name: string; mtime: number; size: number; etag: string | null
  allow_upload: boolean; allow_delete: boolean; readonly_descendant: boolean
}
export type IndexData = {
  href: string; kind: 'Index'; uri_prefix: string; allow_upload: boolean; allow_delete: boolean
  allow_search: boolean; allow_archive: boolean; dir_exists: boolean; auth: boolean
  user: string | null; paths: PathItem[]
}
export type EditData = {
  href: string; kind: 'Edit' | 'View'; uri_prefix: string; allow_upload: boolean
  allow_delete: boolean; auth: boolean; user: string | null; editable: boolean
}
export type ServerData = IndexData | EditData

export function decodeIndexData(value: string): ServerData {
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as ServerData
}
