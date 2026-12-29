<?php

use App\Model\Person as Human;
use SilverStripe\ORM\DataObject;

class Page extends DataObject
{
    private static $db = [
        'Title' => 'Varchar(255)',
    ];

    private static $has_one = [
        'Author' => Human::class,
    ];

    /** @return string */
    public function Link($action = null) {}

    protected function getSecret() {}

    // class Commented { public function getNope() {} }
    public function Summary(): string
    {
        return "class Fake { public function getFake() {} }";
    }
}
