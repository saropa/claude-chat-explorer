/**
 * The one translator that calls vscode.l10n with a variable. Its argument is always an entry of a strings*.ts table (or an
 * older table listed in scripts/l10n_extract.js), which is how the text reaches the English bundle. Pass it to page
 * builders and pure formatters. For a literal in a file that imports vscode, call vscode.l10n.t directly instead: the
 * extractor rejects a literal passed to hostTr.
 */
import * as vscode from 'vscode';
import { Tr } from './l10nTable';

// l10n.t is read at call time, not stored: the extractor rejects l10n.t used as a value, and tests swap the stub.
export const hostTr: Tr = (message, ...args) => vscode.l10n.t(message, ...args);
