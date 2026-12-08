/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MessageKey } from './i18n';

export const messages: Partial<Record<MessageKey, string>> = {
  name_cannot_be_default: '"default" という名前は使用できません',
  name_empty_error: '名前を入力してください',
  name_format_error: '名前は文字で始まり、英数字とアンダースコアのみ使用できます',
  name_max_length_error: '名前は %d 文字を超えることはできません',
  output_dir_prompt: '出力ディレクトリを選択',
  template_type_prompt: 'テンプレートタイプを選択',
  apex_class_name_prompt: 'Apex クラス名を入力',
  apex_class_default_template_description: 'コンストラクター付きの標準 Apex クラス',
  apex_class_exception_template_description: 'カスタム例外クラス',
  apex_class_inbound_email_template_description: '受信メールサービスハンドラー',
  apex_class_unit_test_template_description: 'サンプルテストメソッド付きの単体テストテンプレート',
  apex_class_basic_unit_test_template_description: '最小限の単体テストテンプレート',
  apex_class_batchable_template_description: 'バッチ処理可能な Apex クラス',
  apex_class_queueable_template_description: 'キュー処理可能な Apex クラス',
  apex_class_builtin_templates_label: '組み込みテンプレート',
  apex_class_custom_templates_label: 'カスタムテンプレート',
  apex_generate_class_success: 'Apex クラスが正常に作成されました',
  apex_trigger_name_prompt: 'Apex トリガ名を入力',
  apex_trigger_sobject_prompt: 'トリガ対象の sObject を選択または入力',
  apex_trigger_events_prompt: 'トリガイベントを選択',
  apex_trigger_default_template_description: '標準 Apex トリガ',
  apex_trigger_builtin_templates_label: '組み込みテンプレート',
  apex_trigger_custom_templates_label: 'カスタムテンプレート',
  apex_generate_trigger_success: 'Apex トリガが作成されました',
  log_panel_filter: 'ログを絞り込む',
  log_panel_live: 'ライブ更新',
  log_panel_live_hint: 'このパネルの表示中は 2 秒ごとに組織のログを確認します',
  log_panel_time: '時刻',
  log_panel_operation: '処理',
  log_panel_user: 'ユーザー',
  log_panel_result: '結果',
  log_panel_availability: '保存先',
  log_panel_size: 'サイズ',
  log_panel_loading: 'Apex デバッグログを読み込み中…',
  log_panel_no_match: '絞り込み条件に一致するログがありません',
  log_panel_in_org: '組織内',
  log_panel_open_failed: 'この Apex デバッグログを開けませんでした。',
  log_get_pick_log: '開く Apex デバッグログを選択',
  log_get_refresh: '組織のログを更新',
  log_get_saved_with_size: '保存済み・%s',
  log_get_in_org: '組織内・%s',
  log_get_time_unknown: '実行時刻は不明です',
  log_get_no_logs: 'Apex デバッグログが見つかりません',
  log_get_title: 'Apex デバッグログ',
  log_get_saved: '保存済み',
  log_get_anonymous: '匿名 Apex',
  log_get_no_org: 'デバッグログを表示するには組織に接続してください',
  log_get_org_unavailable: '組織のログを読み込めませんでした。更新して再試行してください。',
  log_get_saved_unavailable: '保存済みのログを読み込めませんでした',
  exec_anon_runtime_unknown: '匿名 Apex の実行中に未処理の例外が発生しました。'
};
