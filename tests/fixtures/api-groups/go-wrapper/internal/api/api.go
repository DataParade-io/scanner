package api

import (
	"net/http"

	"example.com/auth/internal/scim"
)

func (a *API) routes() http.Handler {
	r := newRouter()
	r.Get("/health", a.health)
	r.Route("/user", func(r *router) {
		r.Get("/", a.userGet)
		r.Post("/", a.userUpdate)
	})
	r.With(a.limit).
		With(a.captcha).Post("/recover", a.recover)
	r.Route("/admin", func(r *router) {
		r.Route("/users", func(r *router) {
			r.Get("/", a.adminUsers)
			r.Route("/{user_id}", func(r *router) {
				r.Get("/", a.adminUserGet)
			})
		})
		r.Route("/audit", func(r *router) {
			r.Get("/", a.adminAudit)
		})
	})
	r.Route(scim.BasePath, func(r *router) {
		r.Get("/Schemas", a.scimSchemas)
		r.Get("/ResourceTypes", a.scimResourceTypes)
	})
	return r.chi
}
