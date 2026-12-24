declare module 'node:http' {
  import type { EventEmitter } from 'node:events';

  export interface IncomingHttpHeaders {
    [key: string]: string | string[] | undefined;
  }

  export interface IncomingMessage extends EventEmitter {
    method?: string;
    url?: string;
    headers: IncomingHttpHeaders;
    socket: { remoteAddress?: string };
    destroy(error?: Error): this;
    setEncoding(encoding: string): this;
  }

  export interface ServerResponse extends EventEmitter {
    statusCode: number;
    writableEnded?: boolean;
    writableFinished?: boolean;
    destroyed?: boolean;
    setHeader(name: string, value: string | string[]): void;
    writeHead(statusCode: number, headers?: Record<string, string | string[]>): this;
    end(chunk?: string | Uint8Array): void;
  }

  export interface Server extends EventEmitter {
    listen(port?: number, hostname?: string, listeningListener?: () => void): this;
    close(callback?: (err?: Error) => void): this;
    address(): { port: number; family: string; address: string } | string | null;
  }

  export function createServer(
    requestListener: (req: IncomingMessage, res: ServerResponse) => void
  ): Server;
}

declare module 'node:events' {
  export class EventEmitter {
    on(event: string, listener: (...args: unknown[]) => void): this;
    once(event: string, listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
    removeListener(event: string, listener: (...args: unknown[]) => void): this;
  }
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}

declare const process: {
  env: Record<string, string | undefined>;
  argv: string[];
  cwd(): string;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
};
