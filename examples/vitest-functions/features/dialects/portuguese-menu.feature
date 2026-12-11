# language: pt
@playbook @dialects
Funcionalidade: Read the Brew Buddy menu written in Portuguese keywords
  A playbook for a feature file that starts with `# language: pt`. Only the Gherkin keywords
  are Portuguese (Dado, Quando, Então, E, Mas); the step text reuses the existing English steps
  in src/steps/menu.ts and src/steps/requests.ts. Each keyword maps to Given, When or Then by
  the step's keywordType, so the runner binds these steps exactly as it binds the English ones.

  Cenário: o menu tem pelo menos um item
    Dado the Brew Buddy API base URL is configured
    Quando I request the menu listing
    Então the response status should be 200
    E the menu should contain at least one item
    Mas the response status should not be 404
