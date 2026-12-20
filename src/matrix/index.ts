export { MatrixEventDeduplicator } from "./deduplicator";
export { startMatrixOAuth, takeMatrixOAuthCallback } from "./oauth";
export {
  createMatrixSsoUrl,
  discoverMatrixLogin,
} from "./discovery";
export type {
  MatrixIdentityProvider,
  MatrixLoginDiscovery,
} from "./discovery";
export {
  MatrixGatewayError,
  MatrixSendError,
  isExpiredSessionError,
  mapLoginError,
  mapOperationError,
  mapSessionError,
} from "./errors";
export {
  OfficialMatrixClientFactory,
  matrixStorageNamespace,
} from "./factory";
export { createMatrixGateway, MatrixSdkGateway } from "./gateway";
export type {
  PresentVerificationSas,
  VerificationSasDecision,
  VerificationSasPresentation,
} from "./encryption-trust-adapter";
export type { MatrixSdkGatewayOptions } from "./gateway";
export {
  normalizeMatrixEvent,
  normalizeMatrixRoom,
  rememberMatrixRoomAvatar,
  rememberMatrixRoomProfileAvatar,
  resolvedMatrixRoomMemberAvatar,
} from "./normalize";
export type {
  MatrixClientFactory,
  MatrixClientFactoryOptions,
  MatrixClientHandle,
} from "./sdk-types";
export type {
  CryptoState,
  CreateConversationRequest,
  DownloadAttachmentRequest,
  EditMessageRequest,
  MatrixEventContextPage,
  MatrixEventContextRequest,
  MatrixGateway,
  MatrixGatewayErrorCode,
  MatrixGatewayErrorShape,
  MatrixGatewayEvent,
  MatrixGatewayListener,
  MatrixHistoryScanPage,
  MatrixHistoryScanRequest,
  MatrixPublicRoomSearchPage,
  MatrixPublicRoomSearchRequest,
  MatrixPublicRoomSearchResult,
  MatrixRoomEventSearchPage,
  MatrixRoomEventSearchRequest,
  MatrixSearchContextItem,
  MatrixSearchRecord,
  MatrixSearchRecordKind,
  MatrixSearchRecordSource,
  MatrixSession,
  PendingDeviceVerification,
  PasswordLoginRequest,
  RedactMessageRequest,
  RetryMessageRequest,
  SendMessageRequest,
  SendMessageResult,
  SendAttachmentRequest,
  SendReactionRequest,
  SyncOptions,
  TimelinePage,
  TokenLoginRequest,
  UserDirectoryResult,
} from "./types";
