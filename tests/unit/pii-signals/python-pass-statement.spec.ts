import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";
import { blankPythonPassStatements } from "../../../src/pii-signals/python-pass-statement";

/** Python's pass statement is not a password occurrence (DATAP-962). */

describe("blankPythonPassStatements", () => {
  it("blanks a pass statement alone on its line or after a colon", () => {
    expect(blankPythonPassStatements("        pass")).toBe("        ");
    expect(blankPythonPassStatements("    except KeyError: pass  # ignore")).toBe("    except KeyError:   # ignore");
    expect(blankPythonPassStatements("class Empty:\n    pass\n")).toBe("class Empty:\n    \n");
  });

  it("keeps a pass that is a field or a value", () => {
    expect(blankPythonPassStatements('data = {"pass": user.pass}')).toBe('data = {"pass": user.pass}');
    expect(blankPythonPassStatements("form.pass = request.form['pass']")).toBe("form.pass = request.form['pass']");
  });
});

describe("matchPiiSignalsInFile", () => {
  it("does not report a pass statement as a password", () => {
    const content = ["def noop():", "    pass", "", "def login(form):", "    return form.password"].join("\n");
    const passwordLines = matchPiiSignalsInFile({ filePath: "auth.py", content })
      .filter((hit) => hit.id === "pd:Password")
      .map((hit) => hit.evidence.startLine);
    expect(passwordLines).toEqual([5]);
  });
});
