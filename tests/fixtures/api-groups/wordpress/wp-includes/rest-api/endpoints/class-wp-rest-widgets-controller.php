<?php
class WP_REST_Widgets_Controller extends WP_REST_Controller {
	public function register_routes() {
		register_rest_route( $this->namespace, '/' . $this->rest_base, array() );
		register_rest_route( $this->namespace, '/' . $this->rest_base . '/(?P<id>[\w\-]+)', array() );
	}
}
