import type { FileInfo } from "../../../src/core/types/file";
import { detectRubyPatterns } from "../../../src/analyzers/ruby/detector";

function routesFile(lines: string[]): FileInfo {
  const content = `${lines.join("\n")}\n`;
  return { path: "config/routes.rb", name: "routes.rb", content, language: "ruby", size: content.length };
}

function routes(lines: string[]): Array<{ group: unknown; line: number; name: string }> {
  return detectRubyPatterns(routesFile(lines))
    .filter((f) => f.pattern === "express_route")
    .map((f) => ({ group: f.properties.apiGroup, line: f.location.startLine, name: f.name }))
    .sort((a, b) => a.line - b.line);
}

describe("Rails route walker (one API group per controller)", () => {
  it("takes the controller from to:, a hash rocket and the controller option", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  get '/health', to: 'health#show'",
      "  post 'webhooks/aws' => 'webhooks#aws'",
      "  match 'my/account', :controller => 'my', :action => 'account', :via => [:get, :put]",
      "  root :to => 'welcome#index'",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([
      [2, "health"],
      [3, "webhooks"],
      [4, "my"],
      [5, "welcome"],
    ]);
  });

  it("gives the routes inside resources, member and collection blocks to the resource", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  resources :users do",
      "    collection do",
      "      delete 'bulk_destroy'",
      "      post :bulk_lock",
      "    end",
      "    member { get 'card' }",
      "    resources :memberships, controller: 'principal_memberships'",
      "  end",
      "  get 'users/settings' => 'site_settings#index'",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([
      [2, "users"],
      [4, "users"],
      [5, "users"],
      [7, "users"],
      [8, "principal_memberships"],
      [10, "site_settings"],
    ]);
  });

  it("puts the controllers of a namespace or a module option in the module", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  namespace :admin do",
      "    get 'search' => 'search#index'",
      "    resources :users, only: [:index]",
      "    namespace :config do",
      "      resources :flags",
      "    end",
      "  end",
      "  scope module: 'v2' do",
      "    resources :posts",
      "  end",
      "  controller :sessions do",
      "    get 'login' => :new",
      "  end",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([
      [3, "admin/search"],
      [4, "admin/users"],
      [6, "admin/config/flags"],
      [10, "v2/posts"],
      [13, "sessions"],
    ]);
  });

  it("gives a route inside a namespace that names no controller to the namespace", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  namespace :site do",
      "    get 'settings'",
      "  end",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([[3, "site"]]);
  });

  it("makes no API group of a redirect, a proc, a Rack app, a mount or a test-only route", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  get 'a' => redirect('/b')",
      "  get '/favicon.ico', to: proc { [200, {}, ['']] } if Rails.env.test?",
      "  mount Sidekiq::Web => '/sidekiq'",
      "  if Rails.env.development?",
      "    get 'dev' => 'dev#index'",
      "  end",
      "  get 'real' => 'real#index', :constraints => AdminConstraint.new",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([[8, "real"]]);
  });

  it("reads a route that spans lines as one statement at its first line", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  get '/issues/imports/new', :to => 'imports#new',",
      "        :defaults => {:type => 'IssueImport'}, :as => 'new_issues_import'",
      "  post '/imports', :to => 'imports#create'",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group])).toEqual([
      [2, "imports"],
      [4, "imports"],
    ]);
  });

  it("names the group of the Doorkeeper engine", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  use_doorkeeper do",
      "    controllers :applications => 'oauth2_applications'",
      "  end",
      "end",
    ]);
    expect(found.map((f) => [f.line, f.group, f.name])).toEqual([[2, "doorkeeper", "Doorkeeper API"]]);
  });

  it("names the component after the controller path", () => {
    const found = routes([
      "Rails.application.routes.draw do",
      "  namespace :admin do",
      "    resources :site_settings",
      "  end",
      "end",
    ]);
    expect(found.map((f) => f.name)).toEqual(["Admin Site Settings API"]);
  });
});
