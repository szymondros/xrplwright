import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page, Route, WebSocketRoute } from '@playwright/test';
import { decode } from 'xrpl';

import { engineResult } from '../../ledger/XrplLedger.js';
import { BaseWallet, type WalletOptions } from '../BaseWallet.js';
import { signSignIn } from './signin.js';
import {
  PAYLOAD_SOCKET,
  SIGN_IN_PAGE,
  XAMAN_ORIGINS,
  type XamanPayloadResult,
  type XamanRequest,
} from './protocol.js';

/** A placeholder API key when the dapp has not signed in yet (the SDK only requires a UUID). */
const DEFAULT_CLIENT_ID = '00000000-0000-4000-8000-000000000000';

interface Payload {
  uuid: string;
  txjson: Record<string, any>;
  options: Record<string, any>;
  customMeta: Record<string, any>;
  createdAt: Date;
  /** Settles when the "user" has signed or rejected (and Xaman has submitted). */
  settled: Promise<XamanPayloadResult>;
  result?: XamanPayloadResult;
}

/**
 * Stands in for Xaman for dapps using the browser `xumm` SDK. The dapp keeps
 * its real SDK: sign-in, payloads and their WebSocket are answered by this
 * wallet through Playwright's routing, and payloads are signed with a real key.
 *
 * Supported: `authorize()` (sign-in popup), `user.*`, remembered sessions,
 * `payload.create`, `get`, `subscribe`, `createAndSubscribe`, `cancel`; payloads
 * with `txjson` (submitted unless `options.submit` is false) and `SignIn`.
 * Not supported: payloads created by the dapp's backend, xApps, push.
 *
 * Requests are logged as `signin` and `payload` (with the payload's `txjson`).
 */
export class XamanWallet extends BaseWallet<XamanRequest> {
  readonly name = 'xaman';

  private readonly contexts = new WeakSet<BrowserContext>();
  private readonly payloads = new Map<string, Payload>();
  private readonly userToken = randomUUID();
  private clientId = DEFAULT_CLIENT_ID;

  constructor(options: WalletOptions) {
    super(options);
  }

  /** Routes Xaman's endpoints in the page's browser context (popups included). */
  async install(page: Page): Promise<void> {
    const context = page.context();
    if (this.contexts.has(context)) return;
    this.contexts.add(context);

    // Playwright tries the most recently added route first: the catch-all goes first.
    await context.route(XAMAN_ORIGINS, (route) => this.fallback(route));
    await context.route(SIGN_IN_PAGE, (route) => this.signInPage(route));
    await context.route('https://oauth2.xumm.app/token', (route) =>
      route.fulfill({ json: { access_token: this.jwt(), token_type: 'Bearer', expires_in: 86_400, scope: 'XummPkce' } }),
    );
    await context.route('https://oauth2.xumm.app/userinfo', (route) => route.fulfill({ json: this.userInfo() }));
    await context.route('https://xumm.app/api/v1/jwt/**', (route) => this.api(route));
    await context.routeWebSocket(PAYLOAD_SOCKET, (socket) => this.socket(socket));
  }

  /** The outcome of a payload, once the wallet has signed or rejected it. */
  async payloadResult(uuid: string): Promise<XamanPayloadResult> {
    const payload = this.payloads.get(uuid);
    if (!payload) throw new Error(`xrplwright: no Xaman payload ${uuid}`);
    return payload.settled;
  }

  // --- sign-in -------------------------------------------------------------

  private signInPage(route: Route) {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    this.clientId = query.get('client_id') || this.clientId;
    const redirectUri = query.get('redirect_uri');
    const decision = this.receive(
      { command: 'signin', data: { clientId: query.get('client_id'), redirectUri } },
      { prompt: true },
    );

    const message =
      decision === 'reject'
        ? { source: 'xumm_sign_request_rejected', options: { error: 'access_denied', error_description: 'Sign In rejected' } }
        : {
            source: 'xumm_sign_request_resolved',
            options: {
              full_redirect_uri: withParams(redirectUri ?? 'https://xumm.app/', {
                // Authorization code flow (PKCE) and implicit flow (the `xumm` wrapper's) at once.
                code: randomUUID(),
                state: query.get('state') ?? '',
                access_token: this.jwt(),
                token_type: 'Bearer',
                expires_in: '86400',
              }),
            },
          };

    return route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html><title>Xaman (xrplwright)</title><body>Xaman sign-in (xrplwright)</body><script>' +
        `if (window.opener) window.opener.postMessage(${JSON.stringify(JSON.stringify(message))}, '*');` +
        'setTimeout(() => window.close(), 50);</script>',
    });
  }

  /** A JWT shaped like Xaman's. The SDK decodes it (`sub` is the account) but never verifies it. */
  private jwt(): string {
    const now = Math.floor(Date.now() / 1000);
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return [
      part({ alg: 'HS256', typ: 'JWT' }),
      part({
        client_id: this.clientId,
        app_uuidv4: this.clientId,
        app_name: 'xrplwright',
        usertoken_uuidv4: this.userToken,
        sub: this.address,
        scope: 'XummPkce',
        aud: this.clientId,
        iss: 'https://oauth2.xumm.app',
        iat: now,
        exp: now + 86_400,
        network_type: this.ledger.network.toUpperCase(),
        network_endpoint: this.ledger.url,
      }),
      Buffer.from('xrplwright').toString('base64url'),
    ].join('.');
  }

  private userInfo() {
    return {
      sub: this.address,
      account: this.address,
      name: null,
      domain: null,
      blocked: false,
      source: 'xrplwright',
      kycApproved: false,
      proSubscription: false,
      networkType: this.ledger.network.toUpperCase(),
      networkEndpoint: this.ledger.url,
    };
  }

  // --- API -----------------------------------------------------------------

  private async api(route: Route) {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/jwt\//, '');
    const method = request.method();

    if (path === 'ping') {
      return route.fulfill({
        json: { pong: true, client_id: this.clientId, usertoken_uuidv4: this.userToken, sub: this.address, app_name: 'xrplwright' },
      });
    }
    if (path === 'payload' && method === 'POST') {
      return route.fulfill({ json: this.create(request.postDataJSON() ?? {}) });
    }
    const uuid = /^payload\/([0-9a-f-]+)$/.exec(path)?.[1];
    const payload = uuid ? this.payloads.get(uuid) : undefined;
    if (payload && method === 'GET') return route.fulfill({ json: this.details(payload) });
    if (payload && method === 'DELETE') {
      const cancelled = !payload.result;
      return route.fulfill({
        json: {
          result: { cancelled, reason: cancelled ? 'OK' : 'ALREADY_RESOLVED' },
          meta: this.details(payload).meta,
          custom_meta: payload.customMeta,
        },
      });
    }
    return this.fallback(route);
  }

  private create(body: Record<string, any>) {
    const uuid = randomUUID();
    const txjson: Record<string, any> = body.txjson ?? (body.txblob ? decode(body.txblob) : body);
    const options: Record<string, any> = body.options ?? {};
    const customMeta: Record<string, any> = body.custom_meta ?? {};
    const decision = this.receive(
      { command: 'payload', data: { uuid, txjson, options, custom_meta: customMeta } },
      { prompt: true },
    );

    const payload: Payload = { uuid, txjson, options, customMeta, createdAt: new Date(), settled: Promise.resolve(null as never) };
    payload.settled = this.resolve(payload, decision === 'reject').then((result) => (payload.result = result));
    this.payloads.set(uuid, payload);

    return {
      uuid,
      next: { always: `https://xumm.app/sign/${uuid}`, no_push_msg_received: `https://xumm.app/sign/${uuid}/qr` },
      refs: {
        qr_png: `https://xumm.app/sign/${uuid}_q.png`,
        qr_matrix: `https://xumm.app/sign/${uuid}_q.json`,
        qr_uri_quality_opts: ['m', 'q', 'h'],
        websocket_status: `wss://xumm.app/sign/${uuid}`,
      },
      pushed: false,
    };
  }

  /** The user's answer: sign (and, like Xaman, submit unless `submit: false`), or reject. */
  private async resolve(payload: Payload, reject: boolean): Promise<XamanPayloadResult> {
    const result: XamanPayloadResult = { uuid: payload.uuid, signed: false, hex: null, txid: null, dispatchedResult: '' };
    if (reject) return result;
    try {
      const { TransactionType } = payload.txjson;
      if (TransactionType === 'SignIn') {
        return { ...result, signed: true, ...signSignIn(this.account, withoutType(payload.txjson)) };
      }
      const signed = await this.ledger.sign(this.account, payload.txjson);
      if (payload.options.submit === false) return { ...result, signed: true, hex: signed.tx_blob, txid: signed.hash };
      const response = await this.ledger.submitAndWait(signed.tx_blob);
      return {
        ...result,
        signed: true,
        hex: signed.tx_blob,
        txid: signed.hash,
        dispatchedResult: engineResult(response) ?? '',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`xrplwright: Xaman could not sign payload ${payload.uuid}: ${message}`);
      return { ...result, error: message };
    }
  }

  /** `GET payload/<uuid>`, shaped like Xaman's. */
  private details(payload: Payload) {
    const result = payload.result;
    const resolvedAt = result ? new Date().toISOString() : null;
    const network = this.ledger.network.toUpperCase();
    return {
      meta: {
        exists: true,
        uuid: payload.uuid,
        multisign: false,
        submit: payload.options.submit !== false,
        pathfinding: false,
        pathfinding_fallback: false,
        force_network: null,
        destination: '',
        resolved_destination: '',
        resolved: !!result,
        signed: !!result?.signed,
        cancelled: false,
        expired: false,
        pushed: false,
        app_opened: true,
        opened_by_deeplink: false,
        return_url_app: null,
        return_url_web: null,
        is_xapp: false,
        signers: null,
      },
      application: {
        name: 'xrplwright',
        description: '',
        disabled: 0,
        uuidv4: this.clientId,
        icon_url: '',
        issued_user_token: this.userToken,
      },
      payload: {
        tx_type: payload.txjson.TransactionType ?? '',
        tx_destination: payload.txjson.Destination ?? '',
        tx_destination_tag: payload.txjson.DestinationTag ?? null,
        request_json: payload.txjson,
        origintype: 'WEB',
        signmethod: result?.signed ? 'PIN' : null,
        created_at: payload.createdAt.toISOString(),
        expires_at: new Date(payload.createdAt.getTime() + 86_400_000).toISOString(),
        expires_in_seconds: 86_400,
      },
      response: {
        hex: result?.hex ?? null,
        txid: result?.txid ?? null,
        resolved_at: resolvedAt,
        dispatched_nodetype: result?.dispatchedResult ? network : null,
        dispatched_to: result?.dispatchedResult ? this.ledger.url : null,
        dispatched_result: result?.dispatchedResult || null,
        dispatched_to_node: !!result?.dispatchedResult,
        environment_nodeuri: this.ledger.url,
        environment_nodetype: network,
        multisign_account: null,
        account: result?.signed ? this.address : null,
        signer: result?.signed ? this.address : null,
        user: result ? this.userToken : null,
      },
      custom_meta: payload.customMeta,
    };
  }

  // --- WebSocket and anything else -----------------------------------------

  private async socket(socket: WebSocketRoute) {
    const uuid = PAYLOAD_SOCKET.exec(socket.url())?.[1] ?? '';
    socket.onMessage((message) => {
      if (String(message).includes('"ping"')) socket.send(JSON.stringify({ message: 'Right back at you!' }));
    });
    socket.send(JSON.stringify({ message: `Welcome ${uuid}` }));
    const payload = this.payloads.get(uuid);
    if (!payload) {
      socket.send(JSON.stringify({ expired: true }));
      return;
    }
    socket.send(JSON.stringify({ expires_in_seconds: 86_400 }));
    const result = await payload.settled;
    socket.send(JSON.stringify({ opened: true }));
    socket.send(
      JSON.stringify({
        payload_uuidv4: uuid,
        reference_call_uuidv4: randomUUID(),
        signed: result.signed,
        user_token: true,
        return_url: { app: null, web: null },
        opened_by_deeplink: false,
        custom_meta: payload.customMeta,
        ...(result.txid ? { txid: result.txid } : {}),
      }),
    );
  }

  /**
   * Anything else on Xaman's domains: the sign page a dapp may open, its QR
   * code, or an API the wallet does not emulate. Never reaches Xaman.
   */
  private fallback(route: Route) {
    const url = new URL(route.request().url());
    if (url.hostname === 'xumm.app' && url.pathname.startsWith('/sign/')) {
      if (url.pathname.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: PIXEL });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Xaman (xrplwright)</title><body>Xaman payload (xrplwright)</body>' });
    }
    console.warn(`xrplwright: Xaman request not emulated: ${route.request().method()} ${url.href}`);
    return route.fulfill({ status: 404, json: { error: { reference: 'xrplwright', code: 404 } } });
  }
}

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

function withParams(url: string, params: Record<string, string>): string {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return target.toString();
}

function withoutType({ TransactionType: _t, ...rest }: Record<string, any>) {
  return rest;
}
