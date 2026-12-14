<?php

namespace Drupal\shop\Authentication\Provider;

use Drupal\Core\Authentication\AuthenticationProviderInterface;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

class Cookie implements AuthenticationProviderInterface, EventSubscriberInterface {

  public function applies($request) {
    return TRUE;
  }

}
