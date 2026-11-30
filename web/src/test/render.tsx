import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import App from "../App";

/** Render the whole app at the given path. */
export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
