/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/**
 * Conventions:
 * _message: is for unformatted text that will be shown as-is to
 * the user.
 * _text: is for text that will appear in the UI, possibly with
 * decorations, e.g., $(x) uses the https://octicons.github.com/ and should not
 * be localized
 *
 * If omitted, we will assume _message.
 */

import { type MessageKey } from './i18n';

export const messages: Partial<Record<MessageKey, string>> = {
  apex_code_lens_run_all_with_coverage: 'すべてのテストをカバレッジ付きで実行',
  apex_code_lens_run_with_coverage: 'カバレッジ付きで実行',
  apex_language_server_already_restarting: 'Apex 言語サーバは既に再起動中です。お待ちください。',
  apex_language_server_failed_activate: 'Apex 言語サーバを有効化できませんでした。',
  apex_language_server_loaded: 'インデックス化が完了しました $(check)',
  apex_language_server_loading: 'Apex ファイルをインデックス化しています。しばらくお待ちください... $(sync~spin)',
  apex_language_server_quit_and_restarting: 'Apex 言語サーバが停止しました。再起動中... %d/5',
  apex_language_server_restart: 'Apex 言語サーバを再起動',
  apex_language_server_restart_dialog_clean_and_restart: 'Apex DB をクリーンアップして再起動',
  apex_language_server_restart_dialog_prompt:
    'Apex DB をクリーンアップして再起動しますか？それとも再起動のみ行いますか？',
  apex_language_server_restart_dialog_restart_only: '再起動のみ',
  apex_language_server_restarting: 'Apex 言語サーバを再起動しています... $(sync~spin)',
  client_name: 'Apex 言語サーバ',
  java_binary_missing_text: '%s の Java バイナリ %s が見つかりません。Java のインストールを確認してください。',
  java_bin_missing_text: '%s に Java bin ディレクトリが見つかりません。Java のインストールを確認してください。',
  java_home_expansion_failed_text: 'Java ホームパスの展開に失敗しました。Java のインストールを確認してください。',
  java_runtime_local_text:
    'ローカルの Java ランタイム (%s) はサポートされていません。VS Code の設定の salesforcedx-vscode-apex.java.home に現在のプロジェクト以外のランタイムのパスを設定してください。詳細については、[Java 設定](%s) を参照してください。',
  java_runtime_missing_text:
    'Java ランタイムが見つかりませんでした。VS Code の設定の salesforcedx-vscode-apex.java.home にパスを指定してください。詳細については、[Java 設定](%s) を参照してください。',
  java_version_check_command_failed: 'Java コマンド %s の実行に失敗しました。エラー: %s',
  orphan_process_advice:
    '以下のプロセスリストは、適切にシャットダウンされなかった Apex 言語サーバのインスタンスです。\nこれらのプロセスは、この警告メッセージから停止することも、自分で処理することもできます。\n自分でこれらのプロセスを終了する場合は、関連するドキュメントを参照してプロセスを停止してください。',
  parent_process_id: '親プロセス ID',
  process_command: 'プロセスコマンド',
  process_id: 'プロセス ID',
  source_java_home_env_var_text: '環境変数 JAVA_HOME',
  source_java_home_setting_text: 'VS Code の設定で定義される salesforcedx-vscode-apex.java.home の設定',
  source_jdk_home_env_var_text: '環境変数 JDK_HOME',
  source_missing_text:
    '指定されたフォルダ %s は存在しません。Salesforce Apex 拡張機能の設定方法についての詳細は、[Java 設定](%s) を参照してください。',
  terminate_failed: 'Apex 言語サーバプロセス PID: %d の終了に失敗しました: %s',
  terminate_processes: 'プロセスを終了',
  terminate_show_processes: 'プロセスを表示',
  unknown_error: '不明なエラー',
  wrong_java_version_short: 'サポートされていない Java バージョン',
  wrong_java_version_text:
    'サポートされていない Java バージョンを検出しました。Java 11 以上がサポートされています。拡張機能の実行には [Java 21](https://www.oracle.com/java/technologies/downloads/#java21) を推奨します。詳細については、[Java バージョンの設定](%s) を参照してください。',
  always_auto_terminate: '常に自動終了',
  always_auto_terminate_modal_title: '孤立したプロセスの自動終了を有効にする',
  auto_terminate_confirm_modal:
    '自動終了設定を有効にし、孤立したプロセスを今すぐ終了します。今後のアクティベーション時にも孤立したプロセスを自動的に終了します。この設定は後から設定画面で無効にできます。',
  confirm: '確認',
  yes: 'はい'
};
