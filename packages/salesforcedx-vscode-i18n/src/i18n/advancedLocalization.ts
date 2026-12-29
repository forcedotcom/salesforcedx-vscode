/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { DEFAULT_LOCALE } from '../constants';
import { parseLocale } from '../locale';
import { type AdvancedMessageBundle } from '../types/localization/advancedTypes';
import { type Config, type Locale } from '../types/localization/config';
import { Localization } from './localization';
import { Message } from './message';

/** exported only for test */
export class MessageBundleManager {
  private static instances = new Map<string, MessageBundleManager>();
  private baseMessages: Message | null = null;
  private localeMessages = new Map<Locale, Message>();
  private messageBundles = new Map<string, AdvancedMessageBundle[]>();

  private constructor() {}

  public static getInstance(instanceName: string): MessageBundleManager {
    const instance = MessageBundleManager.instances.get(instanceName);
    if (!instance) {
      const newInstance = new MessageBundleManager();
      MessageBundleManager.instances.set(instanceName, newInstance);
      return newInstance;
    }
    return instance;
  }

  public registerMessageBundle(instanceName: string, bundle: AdvancedMessageBundle): void {
    if (!this.messageBundles.has(instanceName)) {
      this.messageBundles.set(instanceName, []);
    }
    const bundles = this.messageBundles.get(instanceName);
    if (bundles) {
      bundles.push(bundle);
      this.rebuildMessages(instanceName);
      // Refresh any LocalizationService instances that might be using this bundle manager
      const localizationService = LocalizationService.instances.get(instanceName);
      if (localizationService) {
        localizationService.refreshLocalization();
      }
    }
  }

  private rebuildMessages(instanceName: string): void {
    const bundles = this.messageBundles.get(instanceName) ?? [];
    const baseBundle = bundles.find(b => b.type === 'base');
    const localeBundles = bundles.filter(b => b.type === 'locale');

    if (baseBundle) {
      this.baseMessages = new Message(baseBundle.messages);
      localeBundles.forEach(localeBundle => {
        const messageLocale = localeBundle.messages['_locale'];
        const locale = localeBundle.locale ?? parseLocale(messageLocale) ?? DEFAULT_LOCALE;
        const supportedLocale = parseLocale(locale);
        if (supportedLocale) {
          this.localeMessages.set(supportedLocale, new Message(localeBundle.messages, this.baseMessages!));
        }
      });
    }
  }

  public loadMessageBundle(config?: Config): Message {
    if (!this.baseMessages) {
      throw new Error('No base messages registered');
    }

    // Widened to `string` deliberately: external/untrusted callers can still pass an unsupported string at runtime,
    // so keep runtime re-validation meaningful by not letting the type collapse.
    const localeConfig: string = config?.locale ?? DEFAULT_LOCALE;
    const locale = parseLocale(localeConfig);
    if (!locale) {
      return this.baseMessages;
    }

    return this.localeMessages.get(locale) ?? this.baseMessages;
  }
}

export class LocalizationService {
  public static instances = new Map<string, LocalizationService>();
  private _nls: Localization | null = null;
  public readonly messageBundleManager: MessageBundleManager;
  private readonly locale: Locale | undefined;

  private constructor(instanceName: string, locale?: Locale) {
    this.locale = locale;
    this.messageBundleManager = MessageBundleManager.getInstance(instanceName);
  }

  /** First getInstance wins: later same-name calls ignore the locale arg (locale is session-constant). */
  public static getInstance(instanceName: string, locale?: Locale): LocalizationService {
    const instance = LocalizationService.instances.get(instanceName);
    if (!instance) {
      const newInstance = new LocalizationService(instanceName, locale);
      LocalizationService.instances.set(instanceName, newInstance);
      return newInstance;
    }
    return instance;
  }

  public get nls(): Localization {
    if (!this._nls) {
      try {
        const message = this.messageBundleManager.loadMessageBundle(this.locale ? { locale: this.locale } : undefined);
        this._nls = new Localization(message);
      } catch {
        const emptyMessage = new Message({});
        this._nls = new Localization(emptyMessage);
      }
    }
    return this._nls;
  }

  public localize<K extends string>(key: K, ...args: any[]): string {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    return this.nls.localize(key, ...args);
  }

  public refreshLocalization(): void {
    this._nls = null;
  }
}
