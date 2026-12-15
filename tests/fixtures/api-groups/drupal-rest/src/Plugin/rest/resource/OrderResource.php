<?php

namespace Drupal\shop\Plugin\rest\resource;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\rest\Attribute\RestResource;
use Drupal\rest\Plugin\ResourceBase;

/**
 * Represents orders as a resource.
 */
#[RestResource(
  id: "shop_order",
  label: new TranslatableMarkup("Order"),
  uri_paths: [
    "create" => "/shop/order",
  ],
)]
class OrderResource extends ResourceBase {

  public function post(array $data) {
  }

}
