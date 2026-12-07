import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "ecoscope";
export default defineRailway(() => {
  const ecoscope = service("ecoscope", {
    build: { buildCommand: "npm install && npm run build", buildEnvironment: "V3", builder: "NIXPACKS" },
    start: "node server.js",
    replicas: { "sfo": 1 },
    domains: ["ecoscope.iesgdi.org"],
  });

  return project("ecoscope", {
    variables: { managed: false },
    resources: [ecoscope],
  });
});
