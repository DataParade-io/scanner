package client

import "net/http"

type Client struct {
	http *http.Client
	base string
}

func (c *Client) Users() (*http.Response, error) {
	return c.Get("/users")
}

func (c *Client) Get(path string) (*http.Response, error) {
	return c.http.Get(c.base + path)
}
