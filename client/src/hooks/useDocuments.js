import { useCallback, useEffect, useState } from "react";
import { deleteDocument, fetchDocuments, uploadDocument } from "../api.js";

/**
 * Manages uploaded documents, active chat scope checkboxes, and upload/delete actions.
 */
export function useDocuments(authVersion = 0) {
  const [documents, setDocuments] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isLoadingDocs, setIsLoadingDocs] = useState(true);
  const [docsError, setDocsError] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const refreshDocuments = useCallback(async ({ preserveSelection = true } = {}) => {
    setDocsError(null);
    try {
      const docs = await fetchDocuments();
      setDocuments(docs);
      setSelectedIds((prev) => {
        const allIds = docs.map((d) => Number(d.id));
        if (!preserveSelection) return allIds;

        // Keep existing selection for known docs, auto-select any newly appearing docs.
        const prevSet = new Set(prev);
        const existingDocsSet = new Set(allIds);
        const retained = prev.filter((id) => existingDocsSet.has(id));
        const newlyAdded = allIds.filter((id) => !prevSet.has(id));
        return prev.length === 0 && docs.length > 0 && isLoadingDocs
          ? allIds
          : [...retained, ...newlyAdded];
      });
    } catch (err) {
      if (err.status !== 401) {
        setDocsError(err.message);
      }
    } finally {
      setIsLoadingDocs(false);
    }
  }, [isLoadingDocs]);

  useEffect(() => {
    setIsLoadingDocs(true);
    refreshDocuments({ preserveSelection: false });
  }, [authVersion]);

  const handleUpload = useCallback(
    async (file) => {
      if (!file || isUploading) return false;
      setUploadError(null);
      setIsUploading(true);
      try {
        const created = await uploadDocument(file);
        const docs = await fetchDocuments();
        setDocuments(docs);
        setSelectedIds((prev) => {
          const createdId = Number(created?.id);
          if (!createdId || prev.includes(createdId)) return prev;
          return [...prev, createdId];
        });
        return true;
      } catch (err) {
        if (err.status === 409 && err.data?.existingId) {
          setUploadError(`${err.message} (Document #${err.data.existingId})`);
        } else {
          setUploadError(err.message);
        }
        return false;
      } finally {
        setIsUploading(false);
      }
    },
    [isUploading]
  );

  const handleDelete = useCallback(async (rawId) => {
    const id = Number(rawId);
    setDeletingId(id);
    setDocsError(null);
    try {
      await deleteDocument(id);
      const docs = await fetchDocuments();
      setDocuments(docs);
      setSelectedIds((prev) => prev.filter((item) => item !== id));
    } catch (err) {
      setDocsError(err.message);
    } finally {
      setDeletingId(null);
    }
  }, []);

  const toggleSelect = useCallback((rawId) => {
    const id = Number(rawId);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(documents.map((d) => Number(d.id)));
  }, [documents]);

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
  }, []);

  return {
    documents,
    selectedIds,
    isLoadingDocs,
    docsError,
    isUploading,
    uploadError,
    deletingId,
    clearUploadError: () => setUploadError(null),
    clearDocsError: () => setDocsError(null),
    handleUpload,
    handleDelete,
    toggleSelect,
    selectAll,
    clearSelection,
    refreshDocuments,
  };
}
