import Parser from "php-parser";
// Limit the rule to pure guards on fixed variable/index reads. Do not equate
// repeated calls that can have side effects, or comparisons with loose equality.
export function shadowed(source) {
  if (!/\belse\s*if\b/i.test(source)) return [];
  const parser = new Parser({ ast: { withPositions: true } });
  const root = parser.parseCode(source),
    groups = [];
  function guard(test) {
    if (
      test?.kind !== "call" ||
      !["is_numeric", "is_string", "is_int", "is_array", "is_null"].includes(
        test.what?.name,
      )
    )
      return;
    const value = source
      .slice(test.loc.start.offset, test.loc.end.offset)
      .replace(/\s/g, "");
    if (/^[a-z_]+\(\$\w+(?:\[\d+\])?\)$/.test(value)) return value;
  }
  function visit(node) {
    if (!node?.kind) return;
    if (node.kind === "if") {
      const guards = new Map();
      for (
        let branch = node;
        branch?.kind === "if";
        branch = branch.alternate
      ) {
        const test = branch.test;
        let first = test;
        while (first.kind === "bin" && first.type === "&&") first = first.left;
        const name = guard(first);
        if (name && guards.has(name)) {
          const group = guards.get(name);
          if (!group.ranges.length) groups.push(group);
          group.ranges.push([branch.loc.start.line, branch.body.loc.end.line]);
        } else if (guard(test))
          guards.set(name, { line: branch.loc.start.line, name, ranges: [] });
        else if (
          !/^\s*\$\w+(?:\[\d+\])?\s*(?:===|!==)\s*['"][\w-]+['"]\s*$/.test(
            source.slice(test.loc.start.offset, test.loc.end.offset),
          )
        )
          guards.clear();
        visit(branch.body);
        if (branch.alternate?.kind !== "if") visit(branch.alternate);
      }
      return;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value?.kind) visit(value);
    }
  }
  visit(root);
  return groups;
}
