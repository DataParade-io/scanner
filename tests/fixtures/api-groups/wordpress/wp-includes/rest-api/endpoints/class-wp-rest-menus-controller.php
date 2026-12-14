<?php
abstract class WP_REST_Controller {
}

class WP_REST_Menus_Controller extends WP_REST_Controller {
	public function register_routes() {
		register_rest_route( $this->namespace, '/menus', array() );
	}
}
