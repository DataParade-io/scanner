package internal

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

func Routes() http.Handler {
	r := chi.NewRouter()
	r.Get("/health", health)
	r.Route("/users", func(r chi.Router) {
		r.Get("/", listUsers)
		r.Post("/", createUser)
		r.Route("/{id}", func(r chi.Router) {
			r.Delete("/", deleteUser)
		})
	})
	r.With(requireAuth).Post("/orders", createOrder)
	return r
}
