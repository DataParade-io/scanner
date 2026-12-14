Rails.application.routes.draw do
  root to: "welcome#index"

  get "login", to: "account#login"
  post "login", to: "account#login"
  match "logout", controller: "account", action: "logout", via: [:get, :post]

  resources :issues do
    collection do
      get :search
      post :bulk_update
    end
    member { get "diff" }
    resources :notes, controller: "issue_notes", only: [:index, :create]
  end

  namespace :admin do
    get "search" => "search#index"
    resources :users, only: [:index, :destroy]
  end

  get "old-home" => redirect("/")
  mount Sidekiq::Web => "/sidekiq"
  get "/ping", to: "health#show" if Rails.env.test?
end
