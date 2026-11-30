# Contributing

Thank you for looking. This repository is the open standard and its verifiers; the rules for changing it are short.

**Found a way to break it?** That is the most welcome contribution: [SECURITY.md](SECURITY.md).

**A question or an idea:** open an issue. For a new field or a change to the specification, say what it lets a
verifier check that it could not check before.

**A pull request:**

1. Run the tests of the package you touched (commands in [AGENTS.md](AGENTS.md)); CI runs all of them.
2. A change to `SPEC.md` adds a version row in section 13 and, where it can be tested, a vector in `vectors/` made by
   a script, never by hand. Fields are only added ([GOVERNANCE.md](GOVERNANCE.md)).
3. A verifier must fail closed: it never says "valid" for something it did not check.
4. Keep it small and say why. English in code, comments and the specification.

By contributing you agree that your contribution is licensed under the [MIT licence](LICENSE).

Implementing the Word Pass in your own marketplace needs no permission at all: reproduce the vectors and you are an
issuer. Tell us and we link you.
