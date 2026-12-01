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
  progress_running_query: 'Running query',
  soql_query_results: 'SOQL Query Results',
  info_no_default_org:
    'INFO: SOQL Builder requires a default org. Use the "Set a Default Org" button or run "SFDX: Set a Default Org" from the command palette to set one.',
  info_no_default_org_without_org_extension: 'SOQL Builder requires a default org.',
  info_syntax_unsupported: 'INFO: This syntax is not yet supported in SOQL Builder. Instead, use a text editor.',
  info_file_save_success: 'We saved the results as: %s',
  error_sobject_metadata_request:
    "ERROR: We can't retrieve the fields for %s. Make sure that you're connected to an authorized org and have permissions to view the object and fields.",
  error_sobjects_request:
    "ERROR: We can't retrieve the objects in the org. Make sure that you're connected to an authorized org and have permissions to view the objects in the org.",
  error_run_soql_query: "ERROR: We can't run the SOQL query. %s",
  error_unknown_error:
    'ERROR: %s. Unknown error. Open an issue and provide the error message details: https://github.com/forcedotcom/soql-tooling/issues/new/choose.',
  error_data_view_save:
    "ERROR: We can't save the file to the specified directory. Make sure you have write permissions for the directory.",
  soql_query_execution_text: 'SOQL Text Editor Run Query',
  save_query_results_text: 'Save Query Results',
  data_query_selection_text: 'SFDX: Execute SOQL Query with Currently Selected Text',
  data_query_document_text: 'SFDX: Execute SOQL Query with Current File',
  soql_run_query_codelens: 'Run Query',
  soql_query_plan_codelens: 'Get Query Plan',
  query_plan_document_text: 'SFDX: Get SOQL Query Plan with Current File',
  query_plan_table_title: 'Query Plan',
  query_plan_col_cardinality: 'Cardinality',
  query_plan_col_fields: 'Fields',
  query_plan_col_leading_op_type: 'Leading Operation Type',
  query_plan_col_relative_cost: 'Relative Cost',
  query_plan_col_sobject_cardinality: 'sObject Cardinality',
  query_plan_col_sobject_type: 'sObject Type',
  query_plan_notes_header: 'Notes',
  query_plan_notes_description: 'Description',
  query_plan_notes_table: 'Table',
  query_plan_notes_fields: 'Fields',
  query_plan_no_plans: 'No query plans returned',
  data_query_success_message: 'Query executed successfully. Found %d records. Results saved to: %s',
  data_query_error_message: 'Error executing query: %s',
  data_query_error_org_expired:
    'Your org appears to have expired or is no longer accessible. Please refresh your org connection or authorize a new org.',
  data_query_error_session_expired: 'Your session has expired. Please refresh your org connection.',
  data_query_error_invalid_login: 'Invalid login credentials. Please re-authorize your org.',
  data_query_error_insufficient_access:
    'Insufficient access rights. You may not have permission to execute this query.',
  data_query_error_malformed_query: 'The SOQL query is malformed. Please check your query syntax.',
  data_query_error_invalid_field: 'One or more fields in your query are invalid. Please check the field names.',
  data_query_error_invalid_type: 'One or more object types in your query are invalid. Please check the object names.',
  data_query_error_connection: 'Unable to connect to your org. Please check your internet connection and org status.',
  data_query_error_tooling_not_found:
    "The requested metadata was not found. This may be because it doesn't exist or you don't have access to it.",
  data_query_open_file: 'Open File',
  data_query_running_query: 'Running query with %s...',
  data_query_complete: 'Query complete with %d records returned',
  data_query_warning_limit:
    'Warning: The query result is missing %d records due to a %d record limit. Increase the number of records returned by updating the "salesforcedx-vscode-soql.maxQueryLimit" setting to %d or greater than %d.',
  data_query_no_records: 'No records found',
  data_query_table_title: 'Query Results',
  soql_scratch_query_create_error: 'Could not create the SOQL query at %s.',
  soql_file_name_prompt: 'Enter a name for the new SOQL file',
  soql_file_name_empty_error: 'File name cannot be empty',
  soql_file_name_format_error:
    'File name must start with a letter and contain only alphanumeric characters and underscores',
  soql_output_dir_default_description: '(default)',
  soql_output_dir_prompt: 'Select the target directory',
  soql_export_results_file_name_prompt:
    'Enter a file name for the exported results (the .csv or .json extension is added automatically)',
  soql_export_results_file_name_empty_error: 'File name cannot be empty',
  soql_export_results_file_name_format_error:
    'File name contains invalid characters. Avoid \\ / : * ? " < > | and control characters.',
  REST_API: 'REST API',
  REST_API_description: 'Use REST API to execute the query',
  tooling_API: 'Tooling API',
  tooling_API_description: 'Use Tooling API to execute the query',
  query_plan_selection_text: 'SFDX: Get SOQL Query Plan with Currently Selected Text',
  query_plan_running: 'Fetching query plan with %s...',
  query_plan_complete: 'Query plan retrieved successfully'
} as const;

export type MessageKey = keyof typeof messages;
