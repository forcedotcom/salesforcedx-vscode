/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/**
 * Public Aura component JavaScript API (not the private framework implementation).
 * Maintained from the historical vendored sources and their @platform JSDoc:
 * AuraInstance.js, AuraComponentService.js, AuraEventService.js,
 * component/Component.js, controller/Action.js, event/Event.js, util/Util.js,
 * AuraLocalizationService.js. These vendored sources are Apache-2.0 licensed.
 * Upstream: https://github.com/forcedotcom/aura/tree/master/aura-impl/src/main/resources/aura
 * Platform reference: https://developer.salesforce.com/docs/atlas.en-us.lightning.meta/lightning/ref_jsapi_intro.htm
 *
 * This is an exported, browser-safe contract, not a runtime or generated component,
 * Apex, attribute, or event schema. Dynamic values deliberately remain unknown.
 * The declaration namespace avoids colliding with the browser's global Event.
 * The separate auraGlobals.d.ts wrapper exposes this contract in Aura-only projects.
 * Audited source revision, hashes, approved members and scope decisions:
 * test/auraDeclarations/publicApiInventory.json (offline regression fixture).
 */
export declare namespace Aura {
  type Parameters = Record<string, unknown>;
  type ActionState = 'NEW' | 'RUNNING' | 'SUCCESS' | 'FAILURE' | 'ERROR' | 'INCOMPLETE' | 'ABORTED';
  type CallbackState = 'ALL' | 'SUCCESS' | 'ERROR' | 'INCOMPLETE' | 'ABORTED';
  type DateTime = string | number | Date;
  type EventPhase = 'capture' | 'bubble' | 'default';

  /** Live expression returned by Component.getReference; not its resolved value. */
  interface Reference {
    getExpression(): string;
  }

  type EventHandler = ((event: Event) => void) | Reference;

  interface ValueProvider {
    get(expression: string): unknown;
    set?(key: string, value: unknown): unknown;
  }

  interface Component {
    /** Controller action expressions; availability depends on the component definition. */
    get(key: `c.${string}`): Action | undefined;
    /** Attributes and other value providers have application-defined schemas. */
    get(key: string): unknown;
    set(key: string, value: unknown, ignoreChanges?: boolean): unknown;
    find(localId: string): Component | Component[] | undefined;
    find(query: { instancesOf: string }): Component[];
    getEvent(name: string): Event | null;
    getGlobalId(): string;
    getLocalId(): string | undefined;
    getName(): string;
    /** Canonical component type, for example ui:button. */
    getType(): string;
    /** Registers a controller reference or an anonymous event handler; defaults to bubble. */
    addEventHandler(event: string, handler: EventHandler, phase?: EventPhase, includeFacets?: boolean): void;
    /** @deprecated Use addEventHandler instead. */
    addHandler(eventName: string, valueProvider: ValueProvider, actionExpression: string | Reference, insert?: boolean, phase?: EventPhase, includeFacets?: boolean): void;
    removeEventHandler(event: string, handler: EventHandler, phase?: EventPhase): void;
    /** Watches a value expression; method may supply a JavaScript callback instead of an action. */
    addValueHandler(config: { value: string | Reference; event: string; action?: Reference; method?: (event: Event) => void }): void;
    clearReference(key: string): void;
    /** Reads the automatic destruction flag when called without an argument. */
    autoDestroy(): boolean;
    autoDestroy(destroy: boolean): void;
    isConcrete(): boolean;
    addValueProvider(key: string, valueProvider: ValueProvider): void;
    /** Required-version metadata; destroyed components return null and unversioned components may have no value. */
    getVersion(): string | null | undefined;
    getElement(): Element | null;
    getElements(): Element[];
    getConcreteComponent(): Component;
    getSuper(): Component | undefined;
    /** Destroyed components return null instead of a live reference. */
    getReference(expression: string): Reference | null;
    isInstanceOf(descriptor: string): boolean;
    isValid(): boolean;
    isRendered(): boolean;
    destroy(): void;
    superRender(): unknown;
    superAfterRender(): void;
    superRerender(): void;
    superUnrender(): void;
  }

  /** event/Event.js; parameters are specific to each event definition. */
  interface Event {
    getParam(name: string): unknown;
    getParams(): Parameters;
    setParam(name: string, value: unknown): void;
    setParams(params: Parameters): this;
    fire(params?: Parameters): void;
    getSource(): Component;
    getSourceEvent(): Event | null;
    getName(): string | undefined;
    getType(): string;
    getEventType(): string;
    getPhase(): 'capture' | 'bubble' | 'default' | undefined;
    preventDefault(): void;
    stopPropagation(): void;
    pause(): this;
    resume(): void;
  }

  interface ActionError {
    message: string;
    /** Additional server error details depend on the action and execution mode. */
    [name: string]: unknown;
  }

  /** The response passed to setCallback is the action itself, not a separate response class. */
  interface Action {
    getName(): string;
    /** Sets one declared action parameter; like setParams, does not return the action. */
    setParam(name: string, value: unknown): void;
    /** Unlike Event.setParams, Action.setParams does not return the action. */
    setParams(params: Parameters): void;
    getParams(): Parameters;
    getParam(name: string): unknown;
    setCallback(
      scope: unknown,
      callback: (response: Action, component: Component | undefined) => void,
      state?: CallbackState
    ): void;
    getState(): ActionState;
    getReturnValue(): unknown;
    getError(): ActionError[] | undefined;
    setStorable(config?: { ignoreExisting?: boolean }): void;
    isStorable(): boolean;
    setAbortable(): void;
    isAbortable(): boolean;
    setBackground(): void;
    isBackground(): boolean;
  }

  /** util/Util.js: public DOM/class helpers and value predicates only. */
  interface Util {
    /** Aura coercion also treats the strings "false" and "f" as false. */
    getBooleanValue(value: unknown): boolean;
    addClass(element: Element | Component, className: string): void;
    removeClass(element: Element | Component, className: string): void;
    toggleClass(element: Element | Component, className: string, condition?: boolean): boolean;
    hasClass(element: Element | Component, className: string): boolean;
    isUndefined(value: unknown): value is undefined;
    isUndefinedOrNull(value: unknown): value is undefined | null;
    isEmpty(value: unknown): boolean;
    isArray(value: unknown): value is unknown[];
    isObject(value: unknown): boolean;
    isString(value: unknown): value is string;
    isNumber(value: unknown): value is number;
    isFiniteNumber(value: unknown): value is number;
    isBoolean(value: unknown): value is boolean;
    isFunction(value: unknown): boolean;
    isComponent(value: unknown): value is Component;
    isAction(value: unknown): value is Action;
  }

  /** Opaque duration produced by localizationService.duration; no Moment runtime dependency. */
  type Duration = object;

  interface NumberFormat {
    format(value: number): string;
  }

  /** AuraLocalizationService.js: public format/parse, comparison and duration operations. */
  interface LocalizationService {
    formatNumber(value: number): string;
    formatPercent(value: number): string;
    formatCurrency(value: number): string;
    getNumberFormat(format: string, symbols?: string): NumberFormat;
    getDefaultNumberFormat(): NumberFormat;
    getDefaultPercentFormat(): NumberFormat;
    getDefaultCurrencyFormat(): NumberFormat;
    formatDate(value: DateTime, format?: string | null, locale?: string | null): string;
    formatDateTime(value: DateTime, format?: string | null, locale?: string | null): string;
    formatTime(value: DateTime, format?: string | null, locale?: string | null): string;
    formatDateUTC(value: DateTime, format?: string | null, locale?: string | null): string;
    formatDateTimeUTC(value: DateTime, format?: string | null, locale?: string | null): string;
    formatTimeUTC(value: DateTime, format?: string | null, locale?: string | null): string;
    /** The third argument may be strictParsing instead of the deprecated locale. */
    parseDateTime(value: string, format?: string, locale?: string | boolean, strictParsing?: boolean): Date | null;
    parseDateTimeUTC(value: string, format?: string, locale?: string | boolean, strictParsing?: boolean): Date | null;
    parseDateTimeISO8601(value: string | null): Date | null;
    isAfter(first: DateTime, second: DateTime, unit?: string): boolean;
    isBefore(first: DateTime, second: DateTime, unit?: string): boolean;
    isSame(first: DateTime, second: DateTime, unit?: string): boolean;
    isBetween(value: DateTime, from: DateTime, to: DateTime, unit?: string): boolean;
    startOf(value: DateTime, unit?: string | null): Date | null;
    endOf(value: DateTime, unit?: string | null): Date | null;
    duration(value: number, unit?: string): Duration;
    displayDuration(value: Duration, withSuffix?: boolean): string;
    displayDurationInDays(value: Duration): number;
    displayDurationInHours(value: Duration): number;
    displayDurationInMilliseconds(value: Duration): number;
    displayDurationInMinutes(value: Duration): number;
    displayDurationInMonths(value: Duration): number;
    displayDurationInSeconds(value: Duration): number;
    displayDurationInYears(value: Duration): number;
    getDaysInDuration(value: Duration): number;
    getHoursInDuration(value: Duration): number;
    getMillisecondsInDuration(value: Duration): number;
    getMinutesInDuration(value: Duration): number;
    getMonthsInDuration(value: Duration): number;
    getSecondsInDuration(value: Duration): number;
    getYearsInDuration(value: Duration): number;
    /** Both date patterns can fail; the runtime then calls back with null. */
    getToday(timezone: string, callback: (date: string | null) => void): void;
    getDateStringBasedOnTimezone(timezone: string, date: Date, callback: (date: string | null) => void): void;
    UTCToWallTime(date: Date, timezone: string, callback: (date: Date) => void): void;
    WallTimeToUTC(date: Date, timezone: string, callback: (date: Date) => void): void;
    translateFromLocalizedDigits(value: string): string;
    translateToLocalizedDigits(value: string): string;
    translateFromOtherCalendar(value: Date): Date;
    translateToOtherCalendar(value: Date): Date;
    /** @deprecated Use Date.toISOString; invalid inputs are returned unchanged. */
    toISOString<T>(value: T): string | T;
    /** @deprecated */
    isPeriodTimeView(pattern: string): boolean;
    /** @deprecated The label set has no stable public schema. */
    getLocalizedDateTimeLabels(): unknown;
  }

  /** Public storage operations; stored application data has no framework-defined schema. */
  interface Storage {
    getName(): string;
    getSize(): Promise<number>;
    getMaxSize(): number;
    clear(): Promise<void>;
    get(key: string, includeExpired?: boolean): Promise<unknown>;
    getAll(keys?: string[], includeExpired?: boolean): Promise<Parameters>;
    set(key: string, value: unknown): Promise<void>;
    setAll(values: Parameters): Promise<void>;
    remove(key: string, doNotFireModified?: boolean): Promise<void>;
    removeAll(keys: string[], doNotFireModified?: boolean): Promise<void>;
    inFlightOperations(): number;
    suspendSweeping(): void;
    resumeSweeping(): void;
    isPersistent(): boolean;
    isSecure(): boolean;
    getVersion(): string;
    getExpiration(): number;
  }

  interface StorageService {
    getStorage(name: string): Storage | undefined;
    getStorages(): Record<string, Storage>;
    initStorage(config: {
      name: string;
      persistent?: boolean;
      secure?: boolean;
      maxSize?: number;
      expiration?: number;
      debugLogging?: boolean;
      clearOnInit?: boolean;
      version?: string;
      autoRefreshInterval?: number;
    }): Storage;
  }

  interface Aura {
    /** Application configuration token; its schema belongs to the application's tokens file. */
    getToken(token: string): unknown;
    /** Only e.namespace:name lookups are event lookups; unavailable definitions return undefined. */
    get(key: `e.${string}:${string}`): Event | undefined;
    /** Dynamic providers, labels, locale data, and callback return values are not event schemas. */
    get(key: string, callback?: (value: unknown) => unknown): unknown;
    set(key: string, value: unknown): void;
    getReference(expression: string): unknown;
    getRoot(): Component;
    getDefinition(descriptor: string, callback: (definition: unknown) => void): void;
    getDefinitions(descriptors: string[], callback: (definitions: unknown[]) => void): void;
    hasDefinition(descriptor: string): boolean;
    getComponent(globalIdOrElement: string | Element): Component | undefined;
    enqueueAction(action: Action, background?: boolean): void;
    /** Preserves callback arguments and return value; does not invent callback parameters. */
    getCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result;
    createComponent(
      type: string,
      attributes: Parameters,
      callback: (component: Component | null, status: string, errorMessage: unknown) => void
    ): void;
    createComponents(
      components: [type: string, attributes: Parameters][],
      callback: (components: (Component | null)[], status: string, errorMessages: unknown[]) => void
    ): void;
    /** @deprecated Use the browser console instead. */
    log(value: unknown, error?: unknown): void;
    /** @deprecated Use the browser console instead. */
    warning(message: string, error?: Error): void;
    reportError(message: string, error: Error): void;
    /** @deprecated Use getCallback instead. */
    run(callback: () => unknown, name?: string): void;
    /** @deprecated Throw an Error instead. */
    error(message: string, error?: Error): void;
    util: Util;
    localizationService: LocalizationService;
    storageService: StorageService;
  }
}

export declare const $A: Aura.Aura;
