/**
 * Xaman as the browser `xumm` SDK sees it (read from xumm 1.8.1,
 * xumm-oauth2-pkce 2.8.7 and xumm-sdk 1.11.2; see docs/design/xaman.md):
 *
 * - Sign-in: a popup to `https://oauth2.xumm.app/auth` that posts the result to
 *   `window.opener`; then `GET https://oauth2.xumm.app/userinfo`.
 * - Payloads: `https://xumm.app/api/v1/jwt/payload[/<uuid>]` with the JWT as Bearer.
 * - Payload events: WebSocket `wss://xumm.app/sign/<uuid>`.
 *
 * Unlike an extension wallet, nothing is injected into the page: the wallet
 * answers these requests through Playwright's routing of the browser context.
 */

export type XamanCommand = 'signin' | 'payload';

export interface XamanRequest {
  /** `signin`: the user signs in to the dapp. `payload`: the user signs a payload. */
  command: XamanCommand;
  data: {
    /** `signin`: the dapp's Xaman API key, and where Xaman sends the user back. */
    clientId?: string | null;
    redirectUri?: string | null;
    /** `payload`: its UUID, the transaction and the payload options, as the dapp sent them. */
    uuid?: string;
    txjson?: Record<string, any>;
    options?: Record<string, any>;
    custom_meta?: Record<string, any>;
  };
}

/** What became of a payload, as Xaman reports it in `response`. */
export interface XamanPayloadResult {
  uuid: string;
  signed: boolean;
  /** The signed blob (also for `submit: false`). */
  hex: string | null;
  txid: string | null;
  /** The engine result when Xaman submitted it, e.g. `tesSUCCESS`; empty when not submitted. */
  dispatchedResult: string;
  /** Why the wallet could not sign (e.g. autofill failed on an unfunded account). */
  error?: string;
}

export const XAMAN_ORIGINS = /^https:\/\/([a-z0-9-]+\.)?(xumm|xaman)\.app\//;
export const SIGN_IN_PAGE = /^https:\/\/oauth2\.xumm\.app\/auth(\?|$)/;
export const PAYLOAD_SOCKET = /^wss:\/\/xumm\.app\/sign\/([0-9a-f-]+)/;
