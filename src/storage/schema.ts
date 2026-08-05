import type { DBSchema } from "idb";
import type {
  AppSession,
  Conversation,
  TimelineMessage,
} from "../domain/models";

export const DELIMA_DATABASE_VERSION = 7;
export const DEFAULT_DELIMA_DATABASE_NAME = "delima-matrix-client";

export interface StoredSessionRecord extends AppSession {
  readonly schemaVersion: 1;
}

export interface DraftRecord {
  readonly key: string;
  readonly sessionId: string;
  readonly roomId: string;
  readonly text: string;
  readonly updatedAt: number;
  readonly schemaVersion: 1;
}

export interface CachedConversationRecord {
  readonly key: string;
  readonly sessionId: string;
  readonly roomId: string;
  readonly conversation: Conversation;
  readonly position: number;
  readonly updatedAt: number;
  readonly schemaVersion: 1;
}

export interface CachedTimelineRecord {
  readonly key: string;
  readonly sessionId: string;
  readonly roomId: string;
  readonly messages: readonly TimelineMessage[];
  readonly nextBatchToken?: string;
  readonly updatedAt: number;
  readonly schemaVersion: 1;
}

export type MetadataValue = string | number | boolean;

export interface MetadataRecord {
  readonly key: string;
  readonly value: MetadataValue;
  readonly updatedAt: number;
}

export interface DelimaDatabaseSchema extends DBSchema {
  sessions: {
    key: string;
    value: StoredSessionRecord;
    indexes: { "by-last-used": number };
  };
  drafts: {
    key: string;
    value: DraftRecord;
    indexes: { "by-session": string; "by-updated-at": number };
  };
  conversations: {
    key: string;
    value: CachedConversationRecord;
    indexes: { "by-session": string; "by-updated-at": number };
  };
  timelines: {
    key: string;
    value: CachedTimelineRecord;
    indexes: { "by-session": string; "by-updated-at": number };
  };
  metadata: {
    key: string;
    value: MetadataRecord;
    indexes: { "by-updated-at": number };
  };
}
