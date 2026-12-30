declare module 'faye' {
  export class Client {
    constructor(topic: string, options?: object);
    setHeader(name: string, value: string): void;
    on(event: string, callback: () => void): void;
    addExtension(extension: object): void;
    subscribe(channel: string, callback: (message: any) => void): Subscription;
    disconnect(): void;
  }

  export class Subscription {}
}
