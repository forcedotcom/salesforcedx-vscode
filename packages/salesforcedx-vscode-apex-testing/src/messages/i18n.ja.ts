/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MessageKey } from './i18n';

export const messages: Partial<Record<MessageKey, string>> = {
  apex_test_results_empty: 'Apex テストを実行すると、結果がここに表示されます。',
  apex_test_results_test: 'テスト',
  apex_test_results_outcome: '結果',
  apex_test_results_coverage: 'クラスのカバレッジ',
  apex_test_results_runtime: '実行時間',
  apex_test_results_runtime_help: '実行時間のしきい値について',
  apex_test_results_runtime_threshold: '%s ミリ秒を超える実行時間は赤色で表示されます。',
  apex_test_results_edit_coverage_threshold: 'カバレッジのしきい値設定を編集',
  apex_test_results_edit_runtime_threshold: '実行時間のしきい値設定を編集',
  apex_test_results_coverage_unavailable: '取得不可',
  apex_test_results_low_coverage: 'カバレッジしきい値未満',
  apex_test_results_meets_coverage_threshold: 'カバレッジのしきい値を満たしています',
  apex_test_results_coverage_help: 'クラスのカバレッジについて',
  apex_test_results_coverage_warning_legend: '%d%% 未満は黄色',
  apex_test_results_coverage_good_legend: '%d%% 以上は緑色',
  apex_test_results_coverage_explanation:
    '各テストが実行したクラスとトリガーのうち、カバレッジがしきい値未満の件数で並べ替えます。1 回クリックすると多い順、もう一度クリックすると少ない順になります。割合はテスト実行全体の値です。行数を選択すると未カバーの行が表示されます。',
  apex_test_results_uncovered_lines: 'カバーされていない行',
  apex_test_results_show_uncovered: 'カバーされていない %d 行を表示 (%s)',
  apex_test_results_copy_uncovered: 'カバーされていない行をコピー',
  apex_test_results_uncovered_copied: 'カバーされていない行をコピーしました',
  apex_test_results_copy_failed: 'カバーされていない行をコピーできませんでした。',
  apex_test_results_filter_help: '結果の絞り込みについて',
  apex_test_results_filter_placeholder: '結果を絞り込む',
  apex_test_results_filter: 'テスト名、対象のクラス・トリガー名、失敗メッセージで絞り込む',
  apex_test_results_failed_only: '失敗のみ',
  apex_test_results_no_matches: '一致するテストがありません',
  apex_test_results_expand_all: 'すべて展開',
  apex_test_results_collapse_all: 'すべて折りたたむ',
  apex_test_results_collapse: '折りたたむ',
  apex_test_results_component: '1 件',
  apex_test_results_components: '%d 件',
  apex_test_results_below: 'しきい値未満 %d 件',
  apex_test_results_show_more_coverage: 'ほか %d 件を表示',
  apex_test_results_recent_runs: '最近の実行',
  apex_test_results_latest_run: '最新の実行',
  apex_test_results_run_outcome: '成功 %d 件・失敗 %d 件',
  apex_test_results_run_outcome_with_skips: '成功 %d 件・失敗 %d 件・スキップ %d 件',
  apex_test_results_view_report: 'レポートを表示',
  apex_test_results_copy_report: 'レポートをコピー',
  apex_test_results_report_copied: 'レポートをコピーしました',
  apex_test_results_report_copy_failed: 'レポートをコピーできませんでした',
  apex_test_results_report_open_failed: 'Apex テストレポートを開けませんでした。%s',
  apex_test_results_opening: 'ソースを開いています…',
  apex_test_results_pass: '成功',
  apex_test_results_fail: '失敗',
  apex_test_results_compile_fail: 'コンパイル失敗',
  apex_test_results_skip: 'スキップ',
  apex_test_results_open_failed: 'Apex ソースを開けませんでした。%s',
  apex_test_results_org_changed: 'ソースを開くには、テストを実行した組織に切り替えてください。',
  apex_test_results_source_conflict:
    'Salesforce Services の出力に表示されているソースの競合を解決してから、もう一度お試しください。',
  apex_test_results_source_missing: 'ワークスペースまたは組織にソースが見つかりません。',
  apex_test_results_workspace_unavailable: 'ワークスペースの既存の Apex ソースを確認できませんでした。',
  retrieving_tests_message: 'テストを取得しています…',
  run_workspace_tests_with_coverage_title: 'SFDX: ワークスペースの Apex テストをコードカバレッジ付きで実行',
  run_org_tests_with_coverage_title: 'SFDX: 組織のすべての Apex テストをコードカバレッジ付きで実行',
  run_stale_workspace_tests_with_coverage_title: 'ワークスペースの古いテストをコードカバレッジ付きで再実行',
  run_stale_org_tests_with_coverage_title: '組織の古いテストをコードカバレッジ付きで再実行',
  apex_test_suites_parent_text: 'Apex テストスイート',
  apex_test_suite_edit_text: 'SFDX: Apex テストスイートを編集',
  colorizer_coverage_apply_failed_message: 'コードカバレッジを適用できませんでした。%s',
  apex_test_suite_name_input_prompt: '希望する Apex テストスイート名を入力してください:',
  apex_test_aggregate_failed_message: '%s 件のテストが失敗しました',
  apex_test_failed_no_details_message: 'テストが失敗しました',
  apex_test_completed_with_failures_message:
    '%s が完了しましたが、%d 件のテストが失敗しました。詳細は出力を確認してください。',
  apex_test_suite_no_suites_message: 'Apex テストスイートが見つかりません。'
};
