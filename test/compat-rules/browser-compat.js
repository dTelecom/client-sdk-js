const bigInt = require('eslint-plugin-es-x').rules['no-bigint'];

// long installs optional conversion methods behind typeof BigInt === 'function' && ... .
// Accept only that feature test and its short-circuited branch, even after minification.
function hasBigIntGuard(node) {
  for (let child = node; child.parent; child = child.parent) {
    const { parent } = child;
    if (parent.type !== 'LogicalExpression' || parent.operator !== '&&') continue;
    const test = parent.left;
    if (test.type !== 'BinaryExpression' || !['==', '==='].includes(test.operator)) continue;
    const [probe, value] =
      test.left.type === 'UnaryExpression' ? [test.left, test.right] : [test.right, test.left];
    if (
      probe.type === 'UnaryExpression' &&
      probe.operator === 'typeof' &&
      probe.argument.type === 'Identifier' &&
      probe.argument.name === 'BigInt' &&
      value.type === 'Literal' &&
      value.value === 'function' &&
      (child === parent.right || node === probe.argument)
    ) {
      return true;
    }
  }
  return false;
}

module.exports = {
  meta: bigInt.meta,
  create(context) {
    function report(diagnostic) {
      const { node } = diagnostic;
      if (node.type === 'Identifier' && node.name === 'BigInt' && hasBigIntGuard(node)) return;
      context.report(diagnostic);
    }
    return bigInt.create(Object.create(context, { report: { value: report } }));
  },
};
