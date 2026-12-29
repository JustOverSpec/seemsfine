import type { AnyJsAstNode, JsAstElement } from '@biomejs/runtime/plugin'
import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'

const spaceBefore = new Set([
  'JS_RETURN_STATEMENT',
  'JS_FOR_STATEMENT',
  'JS_FOR_IN_STATEMENT',
  'JS_FOR_OF_STATEMENT',
  'JS_WHILE_STATEMENT',
  'JS_DO_WHILE_STATEMENT',
])

/** Recognize exported and ambient variables too, so one spacing rule covers the whole declaration group. */
function isVariable(statement: AnyJsAstNode | undefined) {
  const declaration = statement?.kind === 'JS_EXPORT' ? statement.exportClause : statement

  if (declaration?.kind === 'TS_DECLARE_STATEMENT' || declaration?.kind === 'TS_EXPORT_DECLARE_CLAUSE') {
    return declaration.declaration?.kind === 'JS_VARIABLE_DECLARATION_CLAUSE'
  }

  return declaration?.kind === 'JS_VARIABLE_STATEMENT' || declaration?.kind === 'JS_VARIABLE_DECLARATION_CLAUSE'
}

export const statementSpacing = defineRule({
  query: ast('JS_STATEMENT_LIST', 'JS_MODULE_ITEM_LIST'),
  /**
   * Compare statements within one list so a nested block starts with a clean slate. The syntax tree
   * identifies returns, loops and declaration groups even when a string contains the same keywords.
   *
   * Advance through the source by each statement's full text length and inspect only the comments
   * and whitespace between siblings. A blank line on either side of a comment counts. A blank line
   * inside a comment belongs to the comment itself.
   */
  run(list) {
    const source = list.text
    const statements = list.children()
    let position = 0

    for (const [index, statement] of statements.entries()) {
      let spacing = ''

      for (;;) {
        const trivia = source.slice(position).match(/^(?:\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)/)

        if (!trivia) break

        const piece = trivia[0]

        // Count each comment as text so a blank line inside it cannot separate statements.
        spacing += piece.startsWith('/') ? 'x' : piece
        position += piece.length
      }

      const followsVariables = index > 0 && isVariable(statements[index - 1]) && !isVariable(statement)

      if (
        index > 0 &&
        (spaceBefore.has(statement.kind) || followsVariables) &&
        !/\n[ \t]*\n/.test(spacing.replace(/\r\n?/g, '\n'))
      ) {
        registerDiagnostic(statement, 'error', 'Leave a blank line before this statement.')
      }

      position += statement.text.length
    }
  },
})

export const commentWidth = defineRule({
  query: ast('JS_MODULE', 'JS_SCRIPT'),
  /**
   * Walk tokens and their surrounding whitespace and comments in source order. Push children in
   * reverse so the stack visits the leftmost token first. Counting the whole line includes indentation
   * and code before a trailing comment, while token boundaries keep comment markers in strings harmless.
   *
   * A block comment can span many lines. Remember an overflow until the end of the comment so a
   * shorter closing line cannot hide it and a long comment receives just one diagnostic.
   */
  run(root) {
    const pending: JsAstElement[] = [root]
    let column = 0

    for (;;) {
      const element = pending.pop()

      if (!element) break

      if ('childrenWithTokens' in element) {
        const children = element.childrenWithTokens()

        for (const child of children.toReversed()) pending.push(child)

        continue
      }

      for (const piece of [...element.leadingTrivia(), element, ...element.trailingTrivia()]) {
        let tooWide = false

        for (const char of piece.text) {
          if (char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029') column = 0
          else column += char === '\t' ? 2 : 1

          if (column > 120) tooWide = true
        }

        if (tooWide && 'isComment' in piece && piece.isComment()) {
          registerDiagnostic(piece, 'error', 'Wrap this comment within 120 columns.')
        }
      }
    }
  },
})
