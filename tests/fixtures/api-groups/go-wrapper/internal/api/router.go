package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

type router struct {
	chi chi.Router
}

func newRouter() *router {
	return &router{chi.NewRouter()}
}

func (r *router) Route(pattern string, fn func(*router)) {
	r.chi.Route(pattern, func(c chi.Router) {
		fn(&router{c})
	})
}

func (r *router) Get(pattern string, fn http.HandlerFunc) {
	r.chi.Get(pattern, fn)
}

func (r *router) Post(pattern string, fn http.HandlerFunc) {
	r.chi.Post(pattern, fn)
}

func (r *router) With(fn func(http.Handler) http.Handler) *router {
	return &router{r.chi.With(fn)}
}
