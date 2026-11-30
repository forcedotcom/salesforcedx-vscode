/** POC subset, derived from shipped Aura public runtime JSDoc; not a complete API. */
interface AuraComponent {
  /** POC modeled c.* action lookup; not a general expression resolver. */
  get(key: `c.${string}`): AuraAction;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  find(localId: string): AuraComponent | AuraComponent[] | undefined;
  getEvent(name: string): AuraEvent | null;
  isValid(): boolean;
  getGlobalId(): string;
}
interface AuraEvent {
  getParam(name: string): unknown;
  getParams(): Record<string, unknown>;
  setParams(params: Record<string, unknown>): this;
  fire(params?: Record<string, unknown>): void;
  preventDefault(): void;
}
interface AuraAction {
  setParams(params: Record<string, unknown>): void;
  setCallback(scope: unknown, callback: (response: AuraActionResponse) => void): void;
  setStorable(): void;
  getState(): string;
}
interface AuraActionResponse {
  getState(): 'SUCCESS' | 'ERROR' | 'INCOMPLETE';
  getReturnValue(): unknown;
  getError(): { message: string }[];
}
declare const $A: {
  /** POC modeled e.* event lookup; public get JSDoc does not declare a return type. */
  get(key: `e.${string}`): AuraEvent;
  get(key: string): unknown;
  enqueueAction(action: AuraAction): void;
  getCallback<T extends (...args: never[]) => unknown>(callback: T): T;
  getComponent(globalId: string): AuraComponent | undefined;
  util: {
    addClass(element: Element | AuraComponent, className: string): void;
    removeClass(element: Element | AuraComponent, className: string): void;
    toggleClass(element: Element | AuraComponent, className: string, condition?: boolean): boolean;
    hasClass(element: Element | AuraComponent, className: string): boolean;
    isUndefined(value: unknown): boolean;
    isUndefinedOrNull(value: unknown): boolean;
    isEmpty(value: unknown): boolean;
    isArray(value: unknown): boolean;
  };
  localizationService: {
    formatDate(value: Date | string | number, format?: string, locale?: string): string;
    formatDateTime(value: Date | string | number, format?: string): string;
    formatNumber(value: number): string;
    formatCurrency(value: number): string;
    parseDateTime(value: string, format?: string): Date | null;
    isAfter(first: Date, second: Date, unit?: string): boolean;
  };
};
