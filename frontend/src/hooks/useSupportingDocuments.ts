import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deleteSupportingDocument,
  downloadSupportingDocument,
  fetchSupportingDocuments,
  uploadSupportingDocument,
} from '../lib/api'
import type { SupportingDocument } from '../lib/types'

export interface SupportingDocuments {
  documents: readonly SupportingDocument[]
  loading: boolean
  busy: boolean
  listError: string | null
  actionError: string | null
  handleUpload(file: File): void
  handleDelete(documentId: number): void
  handleDownload(document: SupportingDocument): void
}

/** Supporting attachments live server-side, per evaluation — read on mount
    and refreshed after every transfer. They never join the draft record: no
    autosave, no optimistic copy, the server's list is the only truth. The
    panel decides from `readOnly` whether it serves writes at all. */
export function useSupportingDocuments(): SupportingDocuments {
  const [documents, setDocuments] = useState<readonly SupportingDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const mountedRef = useRef(false)
  // Facts at mount (and re-mounted StrictMode dev runs need the reset too):
  // every async settle checks this before touching state after unmount.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void fetchSupportingDocuments().then((result) => {
      if (cancelled) return
      if (result.ok) {
        setDocuments(result.documents)
        setListError(null)
      } else {
        setListError(result.detail)
      }
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const refresh = useCallback(async () => {
    const result = await fetchSupportingDocuments()
    if (!mountedRef.current) return
    if (result.ok) {
      setDocuments(result.documents)
      setListError(null)
    } else {
      setListError(result.detail)
    }
  }, [])

  const withBusy = useCallback(
    async (action: () => Promise<string | null>): Promise<void> => {
      setBusy(true)
      setActionError(null)
      try {
        const failure = await action()
        if (failure !== null) {
          setActionError(failure)
          return
        }
        await refresh()
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    },
    [refresh],
  )

  const handleUpload = useCallback(
    (file: File) => {
      void withBusy(async () => {
        const result = await uploadSupportingDocument(file)
        return result.ok ? null : result.detail
      })
    },
    [withBusy],
  )

  const handleDelete = useCallback(
    (documentId: number) => {
      void withBusy(async () => {
        const result = await deleteSupportingDocument(documentId)
        return result.ok ? null : result.detail
      })
    },
    [withBusy],
  )

  const handleDownload = useCallback((document: SupportingDocument) => {
    void (async () => {
      setActionError(null)
      const result = await downloadSupportingDocument(document.documentId)
      if (!mountedRef.current) return
      if (!result.ok) {
        setActionError(result.detail)
        return
      }
      const url = URL.createObjectURL(result.blob)
      const anchor = window.document.createElement('a')
      anchor.href = url
      anchor.download = document.fileName
      anchor.click()
      URL.revokeObjectURL(url)
    })()
  }, [])

  return {
    documents,
    loading,
    busy,
    listError,
    actionError,
    handleUpload,
    handleDelete,
    handleDownload,
  }
}
