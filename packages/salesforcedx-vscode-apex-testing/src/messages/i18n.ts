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

export const messages = {
  apex_test_results_submitting: 'Submitting tests…',
  apex_test_results_queued: 'Queued for execution',
  apex_test_results_preparing: 'Preparing tests…',
  apex_test_results_pending: 'Awaiting result',
  apex_test_results_canceling: 'Canceling test run…',
  apex_test_results_running: 'Running tests…',
  apex_test_results_preparing_report: 'Preparing test report…',
  apex_test_results_canceled: 'Test run canceled',
  apex_test_results_submission_error: 'Couldn’t start the test run',
  apex_test_error_already_enqueued:
    'Salesforce already has one or more of these tests queued. Wait for that run to finish before retrying.',
  apex_test_results_run_error: 'Test run ended without a reportable result',
  apex_test_results_view_current_run: 'View current run',
  apex_test_results_all_org: 'All org tests',
  apex_org_aggregate_coverage_text: 'SFDX: Get Org Wide Aggregate Code Coverage',
  apex_org_aggregate_coverage_fetching: 'Getting org-wide aggregate code coverage…',
  apex_org_aggregate_coverage_fetched: 'Retrieved aggregate coverage for %d components.',
  apex_org_aggregate_coverage_empty: 'No org-wide aggregate code coverage is available.',
  apex_org_aggregate_coverage_explanation:
    'Aggregate coverage currently stored in the target org. It is not tied to an individual test run.',
  apex_test_results_methods_complete: '%s of %s methods complete',
  apex_test_results_classes_complete: '%s of %s classes complete',
  apex_test_results_empty: 'Run Apex tests to see results here.',
  apex_test_results_test: 'Test',
  apex_test_results_tests: 'Tests',
  apex_test_results_components_tab: 'Components',
  apex_test_results_apex_class: 'Class',
  apex_test_results_apex_trigger: 'Trigger',
  apex_test_results_type: 'Type',
  apex_test_results_outcome: 'Result',
  apex_test_results_coverage: 'Class coverage',
  apex_test_results_runtime: 'Runtime',
  apex_test_results_runtime_help: 'About the runtime threshold',
  apex_test_results_runtime_threshold: 'Runtime turns red above %s ms.',
  apex_test_results_edit_coverage_threshold: 'Edit coverage threshold setting',
  apex_test_results_edit_runtime_threshold: 'Edit runtime threshold setting',
  apex_test_results_coverage_unavailable: 'Unavailable',
  apex_test_results_low_coverage: 'Below coverage threshold',
  apex_test_results_meets_coverage_threshold: 'Meets coverage threshold',
  apex_test_results_coverage_help: 'About class coverage',
  apex_test_results_coverage_warning_legend: 'Yellow below %d%%',
  apex_test_results_coverage_good_legend: 'Green at %d%% or higher',
  apex_test_results_coverage_explanation:
    'Sort tests by the number of classes and triggers below the threshold, most first. Click again for fewest first. Coverage percentages are for the full run. Select a count to see uncovered lines.',
  apex_test_results_component_coverage_explanation:
    'Aggregate coverage saved with the selected test result. Expanded tests exercised the component; they do not individually own the displayed coverage percentage.',
  apex_test_results_coverage_treemap: 'Coverage treemap',
  apex_test_results_coverage_treemap_help:
    'Components are grouped by namespace. Area represents uncovered executable lines. Green meets the coverage threshold; yellow through red is below it. Fully covered components use a minimum tile size. Select a component to open its source.',
  apex_test_results_no_namespace: 'No namespace',
  apex_test_results_open_coverage_treemap: 'Open Coverage Treemap',
  apex_test_results_lines: 'lines',
  apex_test_results_uncovered_lines: 'Uncovered lines',
  apex_test_results_show_uncovered: 'Show %d uncovered lines in %s',
  apex_test_results_copy_uncovered: 'Copy uncovered lines',
  apex_test_results_uncovered_copied: 'Uncovered lines copied',
  apex_test_results_copy_failed: 'Could not copy uncovered lines.',
  apex_test_results_filter_help: 'About filtering results',
  apex_test_results_filter_placeholder: 'Filter results',
  apex_test_results_filter: 'Filter test names, covered components, or failure messages',
  apex_test_results_filter_components: 'Filter components',
  apex_test_results_failed_only: 'Failed only',
  apex_test_results_failed_tests_only: 'Failed tests only',
  apex_test_results_below_threshold_only: 'Below threshold only',
  apex_test_results_no_matches: 'No matching tests',
  apex_test_results_no_matching_components: 'No matching components',
  apex_test_results_expand_all: 'Expand all',
  apex_test_results_collapse_all: 'Collapse all',
  apex_test_results_collapse: 'Collapse',
  apex_test_results_component: '1 component',
  apex_test_results_components: '%d components',
  apex_test_results_below: '%d below threshold',
  apex_test_results_recent_runs: 'Recent Runs',
  apex_test_results_latest_run: 'Latest Run',
  apex_test_results_run_outcome: '%d passed · %d failed',
  apex_test_results_run_outcome_with_skips: '%d passed · %d failed · %d skipped',
  apex_test_results_view_report: 'View Report',
  apex_test_results_copy_report: 'Copy Report',
  apex_test_results_report_copied: 'Report copied',
  apex_test_results_report_copy_failed: 'Could not copy the report',
  apex_test_results_report_open_failed: 'Could not open the Apex test report. %s',
  apex_test_results_opening: 'Opening source…',
  apex_test_results_pass: 'Passed',
  apex_test_results_fail: 'Failed',
  apex_test_results_compile_fail: 'Compile failed',
  apex_test_results_skip: 'Skipped',
  apex_test_results_open_failed: 'Could not open Apex source. %s',
  apex_test_results_org_changed: 'Switch back to the org that ran the test to open its source.',
  apex_test_results_source_conflict: 'Resolve the source conflict shown in Salesforce Services output and try again.',
  apex_test_results_source_missing: 'The source is unavailable in the workspace or org.',
  apex_test_results_workspace_unavailable: 'Could not check the workspace for existing Apex source.',
  apex_test_run_all_local_test_label: 'All Local Tests',
  apex_test_run_all_local_tests_description_text:
    'Runs all tests in the current org except the ones that originate from installed managed packages',
  apex_test_run_all_test_label: 'All Tests',
  apex_test_run_all_tests_description_text: 'Runs all tests in the current org',
  apex_test_run_codeAction_no_class_test_param_text:
    'Test class not provided. Run the code action on a class annotated with @isTest.',
  apex_test_run_codeAction_no_method_test_param_text:
    'Test method not provided. Run the code action on a method annotated with @isTest or testMethod.',
  apex_test_run_progress_message: '%s (%d test classes)',
  apex_test_run_text: 'SFDX: Run Apex Tests',
  apex_test_suite_create_text: 'SFDX: Create Apex Test Suite',
  apex_test_suite_edit_text: 'SFDX: Edit Apex Test Suite',
  retrieving_tests_message: 'Retrieving tests…',
  apex_test_suite_run_text: 'SFDX: Run Apex Test Suite',
  apex_test_class_run_text: 'SFDX: Run Apex Test Class',
  apex_test_last_class_run_text: 'SFDX: Re-Run Last Run Apex Test Class',
  apex_test_last_method_run_text: 'SFDX: Re-Run Last Run Apex Test Method',
  apex_test_method_run_text: 'SFDX: Run Apex Test Method',
  cannot_determine_workspace: 'Unable to determine workspace folders for workspace',
  channel_name: 'Apex Testing',
  configuration_title: 'Salesforce Apex Testing Configuration',
  run_tests_workspace_default_title: 'SFDX: Run Apex Tests in Workspace',
  run_tests_title: 'SFDX: Run All Apex Tests in Org',
  debug_tests_title: 'SFDX: Debug Apex Tests',
  run_stale_workspace_tests_title: 'Re-run Stale In-Workspace Tests',
  run_stale_org_tests_title: 'Re-run Stale Org Tests',
  run_workspace_tests_with_coverage_title: 'SFDX: Run Apex Tests in Workspace with Coverage',
  run_org_tests_with_coverage_title: 'SFDX: Run All Apex Tests in Org with Coverage',
  run_stale_workspace_tests_with_coverage_title: 'Re-run Stale In-Workspace Tests with Coverage',
  run_stale_org_tests_with_coverage_title: 'Re-run Stale Org Tests with Coverage',
  test_view_name: 'Apex Tests',
  apex_test_suites_parent_text: 'Apex Test Suites',
  apex_test_run_concise: 'Display only failed test results.',
  apex_testing_discovery_source_description: 'Select the source for Apex test discovery.',
  apex_testing_discovery_source_ls_description: 'Use the Language Server (LS) for discovery.',
  apex_testing_discovery_source_api_description: 'Use the Tooling API Test Discovery endpoint for discovery.',
  apex_test_suite_debug_not_supported_message:
    'Test suites cannot be debugged. Please debug individual test classes or methods.',
  apex_test_payload_build_failed_message: 'Failed to build test payload',
  apex_test_suite_name_not_determined_message: 'Suite name could not be determined for suite execution',
  apex_test_suite_empty_message_notification:
    'The following test suite(s) are empty and cannot be run: %s. Add test classes to the suite before running.',
  apex_test_suite_empty_message:
    'This test suite is empty and cannot be run. Add test classes to the suite before running.',
  apex_test_suite_no_suites_message: 'No Apex test suites found.',
  apex_test_mixed_selection_not_supported_message:
    'Running a mix of individual Apex tests and Apex test suites is not supported. Select either individual tests or test suites, not both.',
  apex_test_suite_membership_delete_failed_message: 'Failed to delete %d membership(s)',
  apex_test_discovery_fetch_failed_message: 'Failed to fetch test discovery page: %s',
  apex_test_resolve_suite_children_failed_message: 'Failed to resolve suite children for suite: %s. Error: %s',
  apex_test_debug_failed_message: 'Debug failed: %s',
  apex_test_discovery_partial_warning:
    'Test discovery encountered URL length limits. Some tests may not be visible. Try refreshing or filtering by namespace.',
  apex_test_error_unknown_exception_message:
    'The org could not complete the request. Check that your org is reachable, your authentication is valid, and try again. If the problem continues, re-authorize the org.',
  apex_test_error_auth_message:
    'Authentication failed or your session may have expired. Re-authorize the org (SFDX: Authorize an Org) and try again.',
  apex_test_error_connection_message:
    'Could not reach the org. Check your network connection, VPN, and that the org URL is correct. Then try again.',
  apex_test_error_resource_not_found_message:
    'The requested resource was not found. The org may be unavailable or the test run may have expired.',
  apex_test_error_api_message: 'The org returned an error: %s',
  apex_test_retrieve_org_only_class_text: 'SFDX: Retrieve Org-Only Apex Test Class',
  apex_test_retrieve_org_only_class_codelens_text: 'Org-Only: Download',
  apex_test_retrieve_canceled: 'Retrieve canceled',
  apex_test_debug_org_only_warning_message:
    'Debugging is not supported for tests that exist only in the org and not in your local workspace. Please retrieve the class to your local project first.',
  apex_test_report_open_action: 'Open Report',
  apex_test_report_written_to_message: 'Apex test report saved to: %s',
  apex_test_report_generation_failed_message: 'Failed to generate Apex test report: %s',
  apex_test_report_markdown_preview_tip:
    'Tip: For the best experience viewing the markdown file, open it and run "Markdown: Open Preview" from the Command Palette.\n\n',
  apex_test_successful_execution_message: '%s successfully ran',
  apex_test_successful_execution_with_report_message: '%s successfully ran. Apex test report is ready: %s',
  apex_test_failed_execution_message: '%s failed to run',
  apex_test_completed_with_failures_message: '%s completed with %d failing test(s). Check the output for details.',
  test_explorer_local_namespace_label: '(Local Namespace)',
  test_explorer_unpackaged_metadata_label: '(Unpackaged Metadata)',
  test_explorer_1gp_package_label: '%s (1GP)',
  test_explorer_managed_package_label: '%s (Managed Package)',
  colorizer_no_code_coverage_current_file:
    'No code coverage information was found for file %s. Set "salesforcedx-vscode-apex-testing.retrieve-test-code-coverage": true in your user or workspace settings. Then, run Apex tests that include methods in this file. You can run tests from the Apex Tests sidebar or using the Run Tests or Run All Tests code lens within the file.',
  colorizer_no_code_coverage_on_project:
    'No test run information was found for this project. Set "salesforcedx-vscode-apex-testing.retrieve-test-code-coverage": true in your user or workspace settings, then run Apex tests from the Apex Tests sidebar or using the Run Tests or Run All Tests code lens within a test class file.',
  colorizer_no_code_coverage_in_recent_results:
    'No code coverage information was found in recent test results. Set "salesforcedx-vscode-apex-testing.retrieve-test-code-coverage": true in your user or workspace settings, then run Apex tests from the Apex Tests sidebar or using the Run Tests or Run All Tests code lens within a test class file.',
  colorizer_out_of_sync_code_coverage_data:
    'It looks like this file has been updated. To update your code coverage numbers, run the tests in this file.',
  colorizer_statusbar_hover_text: 'Highlight Apex Code Coverage',
  colorizer_coverage_apply_failed_message: 'Code coverage could not be applied. %s',
  apex_test_suite_name_input_prompt: 'Enter desired Apex test suite name:',
  apex_test_aggregate_failed_message: '%s test(s) failed',
  apex_test_failed_no_details_message: 'Test failed',
  apex_test_results_restored_message:
    'Test results restored from %d previous run(s), most recent: %s. Re-enable via setting: salesforcedx-vscode-apex-testing.restore-previous-results',
  apex_test_results_restored_disable_action: "Don't Restore Again",
  apex_test_codelens_registration_failed: 'Apex test run CodeLenses could not be registered.'
} as const;

export type MessageKey = keyof typeof messages;
