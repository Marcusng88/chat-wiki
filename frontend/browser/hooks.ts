"use client";
import { useEffect } from "react";
import { useDocumentStore } from "@/store/useDocumentStore";
import { useUIStore } from "@/store/useUIStore";
import type { Document } from "@/lib/types";
import { start, upload, send, resolveHITL, generateWiki } from "./runtime";

export function useDocuments() {
  const selected = useDocumentStore((s) => s.selectedDocId);
  useEffect(() => {
    void start();
  }, []);
  useEffect(() => {
    if (selected && !useUIStore.getState().highlight)
      void generateWiki(selected);
  }, [selected]);
}
export function useDocumentUpload() {
  return { upload };
}
export function useChat() {
  return { send, resolveHITL };
}
export function rowToDocument(row: Document) {
  return row;
}
